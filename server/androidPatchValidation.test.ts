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

test('warns when a replacement removes an existing public declaration',()=>{
  const previous='class MainActivity {\n  fun saveFile() { println("saved") }\n  fun playAudio() { println("playing") }\n}';
  const replacement='class MainActivity {\n  fun saveFile() { println("saved") }\n}';
  const r=validateAndroidPatches([{path:'MainActivity.kt',content:replacement}],[{path:'MainActivity.kt',content:previous}]);
  assert.equal(r.status,'review_required');
  assert.equal(r.findings.some(item=>item.code==='removed_declaration'),true);
  assert.match(r.findings.find(item=>item.code==='removed_declaration')?.message ?? '',/playAudio/);
});
test('does not warn when public declarations are preserved',()=>{
  const source='class MainActivity {\n  fun saveFile() { println("saved") }\n}';
  const r=validateAndroidPatches([{path:'MainActivity.kt',content:source+'\n// harmless comment'}],[{path:'MainActivity.kt',content:source}]);
  assert.equal(r.findings.some(item=>item.code==='removed_declaration'),false);
});


test('blocks NUL characters in patch paths',()=>{
  const r=validateAndroidPatches([{path:'app/src/main\\0/evil.kt',content:'class Evil'}]);
  assert.equal(r.status,'blocked');
  assert.equal(r.findings[0].code,'unsafe_patch_path');
});
test('rejects malformed patch objects without throwing',()=>{
  const r=validateAndroidPatches([{path:123,content:'class Evil'} as any,{path:'Valid.kt',content:42} as any]);
  assert.equal(r.status,'blocked');
  assert.equal(r.findings.filter(item=>item.code==='invalid_patch_shape').length,2);
});
