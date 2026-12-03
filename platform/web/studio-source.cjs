'use strict';

// Browser modules live directly under their feature. Node services stay outside src.
const sourceAsset = /^src\/(?:studio\.js|[\w-]+\/[\w-]+\.(?:js|css))$/;

module.exports = function isStudioSource(relative) {
  return sourceAsset.test(relative);
};
