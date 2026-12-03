// Stable entry point, installed by NSIS. All update state is outside business data.
'use strict';
const { app, dialog } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { createStore, verify, compare } = require('./store.cjs');
const releases = 'https://github.com/Winleaks/vr-manager-windows/releases';
async function getBytes(url, limit) {
  const response = await fetch(url,{signal:AbortSignal.timeout(120000),cache:'no-store'});
  if (!response.ok || Number(response.headers.get('content-length'))>limit)
    throw Error('Actualizarea nu a putut fi descărcată.');
  const chunks=[];
  let size=0;
  for await (const chunk of response.body) {
    size+=chunk.length;
    if (size>limit) throw Error('Dimensiune neașteptată.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
function launch() {
  // Avoid a second process consuming a trial marker belonging to the running Hub.
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }
  const oauth=require('./installed-oauth.json');
  globalThis.__VR_HUB_GOOGLE_CLIENT_ID__=oauth.clientId;
  globalThis.__VR_HUB_GOOGLE_CLIENT_SECRET__=oauth.clientSecret;
  const key=fs.readFileSync(path.join(process.resourcesPath,'hub-component-public.pem'));
  const baseDir=path.join(process.resourcesPath,'hub-base');
  const store=createStore(baseDir,path.join(app.getPath('userData'),'component-updates'),key);
  const slot=store.start();
  let update;
  let confirmed=false;
  const bridge={
    version:slot.manifest.version,
    healthy() {
      if (!confirmed) { store.healthy(); confirmed=true; }
    },
    async check() {
      const bytes=await getBytes(releases+'/latest/download/component-channel.json',2*1024*1024);
      const envelope=JSON.parse(bytes);
      const manifest=verify(envelope,key);
      update=undefined;
      if (compare(manifest.version,slot.manifest.version)<=0) return {kind:'current'};
      if (manifest.runtime!==store.base.runtime) return {kind:'installer'};
      update=store.plan(envelope);
      return {kind:'components',version:manifest.version,releaseNotes:manifest.notes,bytes:update.bytes};
    },
    async download(progress) {
      if (!update) throw Error('Verifică versiunea disponibilă.');
      await store.stage(update, f=>getBytes(releases+'/download/v'+f.origin+'/component-'+f.hash,f.size), progress);
    },
    activate() { store.activate(update.manifest.version); }
  };
  globalThis.vrComponentRuntime=Object.freeze(bridge);
  // Compiled main-process modules load native dependencies from the installed ASAR.
  const appModules=path.join(app.getAppPath(),'node_modules');
  const nodePaths=Module._nodeModulePaths;
  Module._nodeModulePaths=function(from) {
    if (from===slot.dir || from.startsWith(slot.dir+path.sep)) return [appModules];
    return nodePaths.call(this,from);
  };
  require(path.join(slot.dir,'dist-electron','main.js'));
}
try { launch(); }
catch (error) { dialog.showErrorBox('Pornirea aplicației a eșuat',error.message); app.exit(1); }
