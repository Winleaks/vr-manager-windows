'use strict';

// Only the runtime compatibility ID uses these exact 0.1.166 equivalents.
// Keys are reviewed schema-compatible revisions, values the matching original
// revisions (LF and CRLF checkouts respectively). Never use for asset integrity.
// Any other edit uses its own digest and triggers the standard runtime check.
const equivalents = {
  // Reviewed against 0.1.170. Only six optional indexes are added, with no
  // changes to tables, triggers, migrations or the format of persisted data.
  'electron/database/billingPublication.ts': {
    '24c7941079158e3cf93605ef7abbebc7679fa9447899a6cf84d53bf2c4de6924': 'e1bd2512955518d3b78dd3cd496c907cf5f96b16409794c8d007d754c8d070a7',
    '6535693bf8e523a97c2cc7515d3802b2ab38b3b510c56e3d5c690f6bdaa61cfb': '09bc89ef6c6d1fab559e85a7ba4f04527c6d010890a68d794b61902c4a0abc00'
  },
  'electron/database/creditNotes.ts': {
    '63702f0183c1bc52b1ab4c5cb888da4cfc68e9827d6fe49c04ff2f65515d047f': '9c81e51575a309518b0ae2e7748507f872db3b357b24dcf83c9f043801cb8620',
    'ec232f28b84846b4b6f38d01cdf9e09a694c4be261613daa0d3adcb88cf1b445': '38e00b0a049b78a59ada1931a6439f8f8f882e82add0d9bfa5707bb20ce7e8df'
  },
  'electron/database/invoicePaymentTerms.ts': {
    'f0935f85b37c899c4c1de35ad4a1f3606c088097312e207213313f5092c357e0': '69a5e77631ca66d529d1582de916ee8fb50f6d3303b4e4ff47426979eaf9093b',
    'cfab690827867472f4e3bc5380ce12ff05a82fe30c1508e06c27ab16af7d330c': 'a453a4b39baf0c7ac41ae66012d39c69c4fcc595823b40a52cdf25b0c4eab08f'
  },
  'electron/database/repositories/billingTransactions.ts': {
    '65961a6c685e18d2094457db26339b5485de6145058b46efac3210f1a484a2a3': 'de4a6d5e289d87b828a7d792a53793d2556a961b98d8606e30e9c3d83ab31f31',
    '5a71dccd9e048b954845e7ef2d285eb7996eadaab3c961e1a9afc7c9ca428126': 'ff8af2904aefae023f4a0c7cac6655087e68ee962526f57412aca2b06c3c2dac'
  },
  'electron/database/schema.ts': {
    '95a07f79ea5eab256882392e09ea6ec590e81d7f3aa713a32bc6cac5e2f9f0ea': '67c887a191bbe63c2461a31800e40ee978d84863bec36de30d19bec61ece443b',
    '4df87d4cd4e122378c135f2fd52ad70a01d694e116f062d77e491e21e842206a': '343c793ed1823b16af4cb9a04da077500946b525645b8df18e00bf7518b4f15d'
  },
  // 0.1.170 schema and migrations unchanged. Only the read projection is scoped.
  'electron/database/normalBillingVisibility.ts': {
    'ad61eac13573f715bf0ba725c8e72086a3d82623e2117cc180011a5766e668fd': 'fd8cfd9485faa1e737de3e241da07eb4889ebef9074e1cba9d18ede6708356b7',
    '53e93521041b0a5157ba9199d9692a201e446cc9c2a78c364425277f4230423d': '961e523ce2c463a1da3d11c748b14180507207c8fe7d7d16d4f93ad24ef39473'
  },
  'electron/database/db.ts': {
    '2777c2b74ee79845f55224c55ea314247012547e104093a08ae8ffe989bd9916': '8b29753429eef03695a986f59cab9e836339cf04ad552fffff2578078aa422fb',
    '35dbdc4d28a0480f10997cce9975ee8f4bb65e89d02a6ad2543a5dfd8bf400c6': 'e1be3771149f75dbdf165cbdc2e3e13b4ad1b70c90232b1b619480f41dd46d57'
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
  const required = { '0.1.168': '0.1.167', '0.1.169': '0.1.168', '0.1.170': '0.1.169', '0.1.171': '0.1.170' }[version];
  if (required && (mode !== 'components' || previous?.version !== required)) {
    throw Error(`${version} requires the compatible signed ${required} component channel.`);
  }
  return mode;
}

module.exports = { compatibilityIdForFile, lockForRuntimeId, updateMode };
