// Jest transform for ESM-only dependencies (better-auth, jose, ...).
// The app runs them through Node's require(esm); Jest 30 only supports that
// on Node 24.9+, so under Node 22 we transpile them to CommonJS instead.
const ts = require("typescript");

module.exports = {
  process(sourceText, sourcePath) {
    const { outputText } = ts.transpileModule(sourceText, {
      fileName: sourcePath.replace(/\.mjs$/, ".js"),
      compilerOptions: {
        allowJs: true,
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    });
    return { code: outputText };
  },
};
