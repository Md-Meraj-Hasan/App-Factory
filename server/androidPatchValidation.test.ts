import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAndroidPatches } from './androidPatchValidation.ts';
test('accepts a normal targeted source change', () => { const r=validateAndroidPatches([{path:'MainActivity.kt',content:'class MainActivity { fun run() = true }'}],[{path:'MainActivity.kt',content:'class MainActivity { fun run() = false }'}]); assert.equal(r.status,'accepted'); });
test('blocks empty replacement',()=>{const r=validateAndroidPatches([{path:'MainActivity.kt',content:'  '}]);assert.equal(r.status,'blocked');assert.equal(r.findings[0].code,'empty_patch');});
test('blocks destructive source shrinkage',()=>{const old='class MainActivity {\n'+'  fun feature() { println("real") }\n'.repeat(30)+'}';const r=validateAndroidPatches([{path:'MainActivity.kt',content:'class MainActivity {}'}],[{path:'MainActivity.kt',content:old}]);assert.equal(r.status,'blocked');});
test('warns on unchanged patch',()=>{const content='class MainActivity { fun run() = true }';const r=validateAndroidPatches([{path:'MainActivity.kt',content}],[{path:'MainActivity.kt',content}]);assert.equal(r.status,'review_required');});
test('blocks absolute and parent-traversal patch paths',()=>{
  for (const path of ['../outside.txt','app/../../outside.txt','/tmp/evil.kt','C:\\temp\\evil.kt']) {
    const r=validateAndroidPatches([{path,content:'class Evil'}]);
    assert.equal(r.status,'blocked',path);
    assert.equal(r.findings[0].code,'unsafe_patch_path');
  }
});
test('accepts safe nested project-relative paths',()=>{
  const r=validateAndroidPatches([{path:'app/src/main/java/MainActivity.kt',content:'class MainActivity'}]);
  assert.equal(r.status,'accepted');
});
test('blocks duplicate paths',()=>{const r=validateAndroidPatches([{path:'A.kt',content:'class A'},{path:'./A.kt',content:'class A2'}]);assert.equal(r.status,'blocked');});
