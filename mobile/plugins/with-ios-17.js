// MLX, which runs the OX model, needs iOS 17 to build (docs/ox-model-design.md, section 5.4).
const { withPodfileProperties, withXcodeProject } = require('expo/config-plugins');

const TARGET = '17.0';

module.exports = (config) =>
  withXcodeProject(
    withPodfileProperties(config, (c) => {
      c.modResults['ios.deploymentTarget'] = TARGET;
      return c;
    }),
    (c) => {
      const configurations = c.modResults.pbxXCBuildConfigurationSection();
      for (const entry of Object.values(configurations)) {
        if (entry?.buildSettings?.IPHONEOS_DEPLOYMENT_TARGET) entry.buildSettings.IPHONEOS_DEPLOYMENT_TARGET = TARGET;
      }
      return c;
    },
  );
