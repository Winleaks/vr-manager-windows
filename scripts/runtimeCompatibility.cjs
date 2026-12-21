'use strict';

// Only the runtime compatibility ID uses these exact 0.1.166 equivalents.
// Keys are the reviewed lint-only revisions, values the matching original
// revisions (LF and CRLF checkouts respectively). Never use for asset integrity.
// Any other edit uses its own digest and triggers the standard runtime check.
const equivalents = {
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

module.exports = { compatibilityIdForFile };
