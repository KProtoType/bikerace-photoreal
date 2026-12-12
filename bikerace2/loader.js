import { GLTFLoader as BaseLoader } from '../vendor/three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from './meshopt_decoder.js';

// Only the compact site maps Three's loader to this module.
export class GLTFLoader extends BaseLoader {
  constructor(manager) {
    super(manager);
    this.setMeshoptDecoder(MeshoptDecoder);
  }
}
