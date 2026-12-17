import esbuild from 'esbuild';

const watch = process.argv[2] === 'watch';
const ctx = await esbuild.context({
  entryPoints: ['src/main.js'],
  bundle: true,
  format: 'cjs',
  target: 'es2020',
  platform: 'browser',
  external: ['obsidian', 'electron', '@codemirror/*', '@lezer/*'],
  outfile: 'main.js',
  logLevel: 'info',
  sourcemap: watch ? 'inline' : false,
});
if (watch) await ctx.watch();
else { await ctx.rebuild(); await ctx.dispose(); }
