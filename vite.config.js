export default {
  // TreeGen is linked from its own checkout next to this one.
  server: { port: 5180, fs: { allow: ['.', '../TreeGen'] } },
  resolve: { dedupe: ['three'] },
  worker: { format: 'es' },
  build: { target: 'esnext', assetsInlineLimit: 0 },
  assetsInclude: ['**/*.glb'],
}
