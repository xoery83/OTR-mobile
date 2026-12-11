const { createRunOncePlugin } = require("expo/config-plugins");

// Prebuild auto-applies the installed Apple plugin unless its run-once entry already exists.
module.exports = createRunOncePlugin((config) => config, "expo-apple-authentication");
