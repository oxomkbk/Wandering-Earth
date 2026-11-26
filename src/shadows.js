/* 静态阴影：场景是静态的，所以只在「几何到位 / 图层开关变化」时重渲一次，之后每帧零成本。
   两张图：冷调 key 光 + 太阳光，各自覆盖地球 + 全部地表发动机（半径 47 的正交体）。
   更远处的物体（飞船 / 空间站）对太阳用解析的行星本影。 */
import * as THREE from 'three';
import { LIGHT, SHADOW_RES } from './lighting.js';
import { DEPTH_MAT } from './hull.js';

const CASTERS = ['02_EARTH', '03_PLANETARY_ENGINES', '04_EQUATORIAL_ENGINES'];
const BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

class StaticShadow {
  constructor(renderer, dir, slots, res) {
    this.renderer = renderer; this.slots = slots;
    this.rt = new THREE.WebGLRenderTarget(res, res, { depthBuffer: true, stencilBuffer: false });
    this.rt.depthTexture = new THREE.DepthTexture(res, res, THREE.UnsignedIntType);
    this.rt.depthTexture.minFilter = this.rt.depthTexture.magFilter = THREE.NearestFilter;
    const R = 47, D = 120;
    this.cam = new THREE.OrthographicCamera(-R, R, R, -R, D - 60, D + 60);
    this.cam.position.copy(dir).multiplyScalar(D);
    this.cam.lookAt(0, 0, 0);
    this.cam.updateMatrixWorld();
    this.cam.layers.set(1);
  }
  render(scene) {
    const r = this.renderer;
    r.setRenderTarget(this.rt);
    r.clear();
    r.render(scene, this.cam);
    r.setRenderTarget(null);
    this.slots.mat.value.copy(BIAS).multiply(this.cam.projectionMatrix).multiply(this.cam.matrixWorldInverse);
    this.slots.map.value = this.rt.depthTexture;
    this.slots.on.value = 1;
  }
}

export class SceneShadows {
  constructor(renderer) {
    this.key = new StaticShadow(renderer, LIGHT.uKeyDir.value, { map: LIGHT.uShadowMap, mat: LIGHT.uShadowMat, on: LIGHT.uShadowOn }, SHADOW_RES);
    this.sun = new StaticShadow(renderer, LIGHT.uSunDir.value, { map: LIGHT.uShadowMap2, mat: LIGHT.uShadowMat2, on: LIGHT.uShadowOn2 }, SHADOW_RES);
    this.dirty = false; this.count = 0;
  }
  render(scene, hull) {
    const restore = hull.forceLOD(CASTERS, 1);
    const prev = scene.overrideMaterial;
    scene.overrideMaterial = DEPTH_MAT;
    this.key.render(scene);
    this.sun.render(scene);
    scene.overrideMaterial = prev;
    restore();
    this.dirty = false; this.count++;
  }
}
