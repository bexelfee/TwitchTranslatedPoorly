export default {
  testEnvironment: "jsdom",
  testMatch: [
    "**/tests/**/*.test.js",
    "**/tests/**/*.spec.js"
  ],
  testPathIgnorePatterns: [
    "<rootDir>/node_modules/"
  ],
  collectCoverageFrom: [
    "src/**/*.js",
    "!src/loader.js"
  ],
  moduleNameMapper: {
    "^@/(.*)$": "<rootDir>/src/$1"
  },
  setupFilesAfterEnv: [
    "<rootDir>/tests/setup.js"
  ],
  transform: {
    "^.+\\.js$": "babel-jest"
  },
  testTimeout: 10000,
  clearMocks: true,
  restoreMocks: true
};
