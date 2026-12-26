import {build} from 'esbuild';import {cp,mkdir,copyFile} from 'node:fs/promises';
await build({
 entryPoints:{bundle:'ui.mjs','board/formula':'board-formula.mjs','board/formula-render':'formula-render.mjs'},
 outdir:'app',bundle:true,splitting:true,chunkNames:'vendor/chunks/[name]-[hash]',minify:true,format:'esm',target:'es2022'
});
await mkdir('app/vendor',{recursive:true});for(const f of ['mathlive-static.css','mathlive-fonts.css'])await copyFile('node_modules/mathlive/'+f,'app/vendor/'+f);await cp('node_modules/mathlive/fonts','app/vendor/fonts',{recursive:true});await mkdir('app/licenses',{recursive:true});await copyFile('node_modules/mathlive/LICENSE.txt','app/licenses/mathlive.txt');await copyFile('node_modules/ts-fsrs/LICENSE','app/licenses/ts-fsrs.txt');await copyFile('node_modules/mathjax-full/LICENSE','app/licenses/mathjax.txt');
