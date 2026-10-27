// The ONE file that knows where three.js lives. Every other kit/render module
// imports THREE from here, so a game that copies the kit to a different depth
// (js/vendor/slipkit/<ver>/) edits this line and addons.js and nothing else --
// tools/kitcopy.sh does it for you.
export * from '../../../three/0.186.1/three.module.js';
