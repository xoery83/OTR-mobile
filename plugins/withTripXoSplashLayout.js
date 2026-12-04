const fs = require("node:fs/promises");
const path = require("node:path");
const { IOSConfig, withDangerousMod, withMod, withXcodeProject } = require("expo/config-plugins");

const tabletImage = "TripXO-Splash-iPad";

module.exports = (config) => {
  // The launch renderer looks up this image before the app loads its asset catalog.
  const tabletResource = `${tabletImage}@2x.png`;
  config = withDangerousMod(config, ["ios", async (config) => {
    const projectRoot = config.modRequest.projectRoot;
    await fs.copyFile(
      path.join(projectRoot, "assets", `${tabletImage}.png`),
      path.join(IOSConfig.Paths.getSourceRoot(projectRoot), tabletResource),
    );
    return config;
  }]);
  config = withXcodeProject(config, (config) => {
    const projectName = config.modRequest.projectName;
    config.modResults = IOSConfig.XcodeUtils.addResourceFileToGroup({
      filepath: path.join(projectName, tabletResource),
      groupName: projectName,
      project: config.modResults,
      isBuildFile: true,
    });
    return config;
  });

  // Register before expo-splash-screen so the generated image and constraints exist first.
  return withMod(config, {
    platform: "ios",
    mod: "splashScreenStoryboard",
    action(config) {
      const document = config.modResults.document;
      const view = document.scenes[0].scene[0].objects[0].viewController[0].view[0];
      const images = view.subviews[0].imageView;
      const fit = images.find((image) => image.$.id === "EXPO-SplashScreen");
      if (!fit) throw new Error("Trip.XO requires the Expo launch image");

      const phoneImage = "SplashScreenLegacy";
      fit.variation = [
        { $: { key: "heightClass=regular-widthClass=compact", hidden: "YES" } },
        { $: { key: "heightClass=compact", hidden: "YES" } },
      ];
      Object.assign(fit.$, { image: tabletImage, userLabel: tabletImage, contentMode: "scaleAspectFill" });
      const constraints = view.constraints[0].constraint;
      const launchLayouts = [
        { id: "TripXO-PhoneFill", mode: "scaleAspectFill", sizeClass: "heightClass=regular-widthClass=compact" },
        { id: "TripXO-PhoneFit", mode: "scaleAspectFit", sizeClass: "heightClass=compact" },
      ];
      const layoutIds = new Set(launchLayouts.map(({ id }) => id));
      view.subviews[0].imageView = [
        ...images.filter((image) => !layoutIds.has(image.$.id)),
        ...launchLayouts.map(({ id, mode, sizeClass }) => ({
          ...fit,
          $: { ...fit.$, id, image: phoneImage, userLabel: phoneImage, contentMode: mode, hidden: "YES" },
          variation: [{ $: { key: sizeClass, hidden: "NO" } }],
        })),
      ];
      view.constraints[0].constraint = [
        ...constraints.filter((constraint) => !layoutIds.has(constraint.$.firstItem)),
        ...launchLayouts.flatMap(({ id }) =>
          constraints.filter((constraint) => constraint.$.firstItem === fit.$.id).map((constraint) => ({
            $: { ...constraint.$, firstItem: id, id: `${id}-${constraint.$.firstAttribute}` },
          })),
        ),
      ];
      const resources = document.resources[0];
      resources.image = [
        ...resources.image.filter((image) => image.$.name !== tabletImage),
        { $: { name: tabletImage, width: "724", height: "543" } },
      ];
      return config;
    },
  });
};
