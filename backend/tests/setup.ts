// Test defaults, applied before src/config.ts is imported. Real values from the shell win.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-0123456789';
