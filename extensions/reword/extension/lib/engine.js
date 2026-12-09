// The on-device model for this build. Service workers can't use import(), so the engine is
// chosen statically: this file points at Chrome's engine in the source tree (which loads
// unpacked in Chrome), and scripts/build.mjs rewrites it for the Firefox and Safari builds.
export { default } from './engines/nano.js';
