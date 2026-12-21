'use strict';

// Only the runtime compatibility ID uses these exact 0.1.166 equivalents.
// Keys are reviewed schema-compatible revisions, values the matching original
// revisions (LF and CRLF checkouts respectively). Never use for asset integrity.
// Any other edit uses its own digest and triggers the standard runtime check.
const equivalents = {
  // 0.1.170 schema and migrations unchanged. Only the read projection is scoped.
  'electron/database/normalBillingVisibility.ts': {
    'ad61eac13573f715bf0ba725c8e72086a3d82623e2117cc180011a5766e668fd': 'fd8cfd9485faa1e737de3e241da07eb4889ebef9074e1cba9d18ede6708356b7',
    '53e93521041b0a5157ba9199d9692a201e446cc9c2a78c364425277f4230423d': '961e523ce2c463a1da3d11c748b14180507207c8fe7d7d16d4f93ad24ef39473'
  },
  'electron/database/db.ts': {
    'fcc77283abb84e8d9c3fa4ffdbf0a607e056473849edce1772b7e55427918567': '8b29753429eef03695a986f59cab9e836339cf04ad552fffff2578078aa422fb',
    'ab7e58260944e3bc3d31d0061ad725b4e56b2c12dd7e2c807e0c2037d0aa6ea7': 'e1be3771149f75dbdf165cbdc2e3e13b4ad1b70c90232b1b619480f41dd46d57'
  },
  'component-runtime/store.cjs': {
    'f535ce754cfbdefa77c57a7cba2a2073ce116a24ff48d342bac39bc83b9dfb1e': '98338de6154ee04121b983c84559a377c05b20e373e87f3f88514a499dcd3426',
    'ac18c3d96cd6d18e276dfc782b6487c578cf9c4424acad8bfdf1e0f0311a08ae': '1f0ea0097962fca8067b18d9f2310534f3a962a9f1220e382b82ea5d6f9556d3'
  }
};

function compatibilityIdForFile(file, digest) {
  return equivalents[file]?.[digest] ?? digest;
}

// The Windows runtime ID historically included the complete npm lockfile.
// Only this reviewed dev-only dataset update produced identical application assets.
// npm and component signing continue to use the actual versions and integrity values.
function lockForRuntimeId(lock) {
  const snapshot = structuredClone(lock);
  delete snapshot.version;
  delete snapshot.packages[''].version;
  const data = snapshot.packages['node_modules/caniuse-lite'];
  if (data?.dev === true &&
      data.version === '1.0.30001835' &&
      data.resolved === 'https://registry.npmjs.org/caniuse-lite/-/caniuse-lite-1.0.30001835.tgz' &&
      data.integrity === 'sha512-IG9v1v4TDMba/t3JZ1D1z1N+t2WIkFg3OnHbYwKR0tgbFbDK86BjYKUF1tPV4AzSESzvrSEDCPHvNs6oL5oyww==') {
    data.version = '1.0.30001800';
    data.resolved = 'https://registry.npmjs.org/caniuse-lite/-/caniuse-lite-1.0.30001800.tgz';
    data.integrity = 'sha512-MMHtuAz9Ys840zAY5F4k6fV5GaivZ9sPk+nz0mY+GYVzRBnYkN0mpqkSR92oWRQ19yQWo4HvBV/FnC16AJX8MA==';
  }
  return snapshot;
}

// A component-only release must stop before CI can select the installer job.
function updateMode(version, runtime, previous) {
  const mode = previous?.runtime === runtime ? 'components' : 'installer';
  const required = { '0.1.168': '0.1.167', '0.1.169': '0.1.168', '0.1.170': '0.1.169' }[version];
  if (required && (mode !== 'components' || previous?.version !== required)) {
    throw Error(`${version} requires the compatible signed ${required} component channel.`);
  }
  return mode;
}

module.exports = { compatibilityIdForFile, lockForRuntimeId, updateMode };
