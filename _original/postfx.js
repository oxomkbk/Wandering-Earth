/* 轻量辉光后处理：亮度提取 -> 双向高斯 -> 合成(ACES + 暗角 + sRGB)
   自包含，不依赖 UnrealBloomPass / EffectComposer，便于离线运行。 */
import * as THREE from 'three';

const VS = `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const FS_BRIGHT = `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uThreshold;
varying vec2 vUv;
void main(){
  vec3 c = vec3(0.0);
  c += texture2D(tSrc, vUv + uTexel * vec2(-1.0,-1.0)).rgb;
  c += texture2D(tSrc, vUv + uTexel * vec2( 1.0,-1.0)).rgb;
  c += texture2D(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb;
  c += texture2D(tSrc, vUv + uTexel * vec2( 1.0, 1.0)).rgb;
  c *= 0.25;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float k = max(0.0, l - uThreshold) / max(l, 1e-4);
  gl_FragColor = vec4(c * k, 1.0);
}
`;

const FS_BLUR = `
uniform sampler2D tSrc;
uniform vec2 uDir;
varying vec2 vUv;
void main(){
  vec3 s = texture2D(tSrc, vUv).rgb * 0.227027;
  s += texture2D(tSrc, vUv + uDir * 1.384615).rgb * 0.316216;
  s += texture2D(tSrc, vUv - uDir * 1.384615).rgb * 0.316216;
  s += texture2D(tSrc, vUv + uDir * 3.230769).rgb * 0.070270;
  s += texture2D(tSrc, vUv - uDir * 3.230769).rgb * 0.070270;
  gl_FragColor = vec4(s, 1.0);
}
`;

const FS_COMP = `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uStrength;
uniform float uExposure;
uniform float uVignette;
varying vec2 vUv;
vec3 aces(vec3 x){
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
void main(){
  vec3 c = texture2D(tScene, vUv).rgb;
  vec3 b = texture2D(tBloom, vUv).rgb;
  c += b * uStrength;
  // 渲染到 RenderTarget 时 three 会强制关掉材质 tone mapping，
  // 所以这里必须自行压缩 HDR；-0.8EV 基础补偿使亮度与 AgX 直出接近
  c *= exp2(uExposure - 1.2);
  c = aces(c);
  vec2 q = vUv - 0.5;
  float v = smoothstep(0.95, 0.24, length(q) * 1.22);
  c *= mix(1.0 - uVignette, 1.0, v);
  c = pow(max(c, 0.0), vec3(1.0 / 2.2));
  gl_FragColor = vec4(c, 1.0);
}
`;

export class PostFX {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.strength = 0.38;
    this.threshold = 1.10;
    this.exposure = 0.0;
    this.vignette = 0.30;

    const rtOpt = {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    };
    this.rtScene = new THREE.WebGLRenderTarget(1, 1, rtOpt);
    this.rtA = new THREE.WebGLRenderTarget(1, 1, { ...rtOpt, depthBuffer: false });
    this.rtB = new THREE.WebGLRenderTarget(1, 1, { ...rtOpt, depthBuffer: false });

    this.matBright = new THREE.ShaderMaterial({
      vertexShader: VS, fragmentShader: FS_BRIGHT, depthTest: false, depthWrite: false,
      uniforms: {
        tSrc: { value: null },
        uTexel: { value: new THREE.Vector2(1, 1) },
        uThreshold: { value: this.threshold },
      },
    });
    this.matBlur = new THREE.ShaderMaterial({
      vertexShader: VS, fragmentShader: FS_BLUR, depthTest: false, depthWrite: false,
      uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } },
    });
    this.matComp = new THREE.ShaderMaterial({
      vertexShader: VS, fragmentShader: FS_COMP, depthTest: false, depthWrite: false,
      uniforms: {
        tScene: { value: null }, tBloom: { value: null },
        uStrength: { value: this.strength }, uExposure: { value: 0 },
        uVignette: { value: this.vignette },
      },
    });

    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.matComp);
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);
    this.quadCam = new THREE.Camera();
    this.setSize(1, 1);
  }

  setSize(w, h) {
    const W = Math.max(2, Math.floor(w));
    const H = Math.max(2, Math.floor(h));
    const bw = Math.max(2, Math.floor(W / 2));
    const bh = Math.max(2, Math.floor(H / 2));
    this.rtScene.setSize(W, H);
    this.rtA.setSize(bw, bh);
    this.rtB.setSize(bw, bh);
    this.matBright.uniforms.uTexel.value.set(1 / W, 1 / H);
    this._bw = bw;
    this._bh = bh;
  }

  _pass(mat, target) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.clear();
    this.renderer.render(this.quadScene, this.quadCam);
  }

  render() {
    const r = this.renderer;
    r.setRenderTarget(this.rtScene);
    r.clear();
    r.render(this.scene, this.camera);

    this.matBright.uniforms.tSrc.value = this.rtScene.texture;
    this.matBright.uniforms.uThreshold.value = this.threshold;
    this._pass(this.matBright, this.rtA);

    this.matBlur.uniforms.tSrc.value = this.rtA.texture;
    this.matBlur.uniforms.uDir.value.set(1 / this._bw, 0);
    this._pass(this.matBlur, this.rtB);

    this.matBlur.uniforms.tSrc.value = this.rtB.texture;
    this.matBlur.uniforms.uDir.value.set(0, 1 / this._bh);
    this._pass(this.matBlur, this.rtA);

    this.matComp.uniforms.tScene.value = this.rtScene.texture;
    this.matComp.uniforms.tBloom.value = this.rtA.texture;
    this.matComp.uniforms.uStrength.value = this.strength;
    this.matComp.uniforms.uExposure.value = this.exposure;
    this.matComp.uniforms.uVignette.value = this.vignette;
    this._pass(this.matComp, null);
  }

  dispose() {
    this.rtScene.dispose(); this.rtA.dispose(); this.rtB.dispose();
    this.matBright.dispose(); this.matBlur.dispose(); this.matComp.dispose();
    this.quad.geometry.dispose();
  }
}
