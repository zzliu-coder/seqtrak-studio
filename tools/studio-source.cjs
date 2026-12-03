'use strict';

const sourceAsset = /^src\/(?:(?:device|ui|styles)\/[\w-]+\.(?:js|css)|ui\/lessons\/[\w-]+\.js)$/;

module.exports = function isStudioSource(relative) {
  return sourceAsset.test(relative);
};
