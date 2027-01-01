import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

test('offline DMG guide distinguishes a blocked launch from a damage warning and optional permissions',async()=>{
 const html=await readFile(new URL('INSTALL.html',import.meta.url),'utf8');
 for(const phrase of ['약 1시간','그래도 열기','개인정보 보호 및 보안','파일 및 폴더','음성 인식','마이크','전체 디스크 접근','손상','실행을 중단','공식 배포','이전','공증'])assert.ok(html.includes(phrase),phrase);
 assert.match(html,/<a [^>]*href="x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension"/);
 assert.doesNotMatch(html,/<script|<iframe|<form|<img|<link\b|\son\w+=/i);
});

test('the native guide opens settings only on request, handles failure and keeps topics separate',{skip:process.platform!=='darwin'},async t=>{
 const dir=await mkdtemp(join(tmpdir(),'maricode-permission-guide-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 await writeFile(join(dir,'main.swift'),`import AppKit
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
var links = [String](), checks = 0
let guide = PrivacyGuide(open: { links.append($0.absoluteString); return false }, voiceStatus: {
    checks += 1
    return "마이크 테스트 " + String(checks)
})
func checkLayout() {
    let content = guide.steps.window!.contentView!
    content.layoutSubtreeIfNeeded()
    let stack = guide.steps.superview!
    let frame = stack.convert(stack.bounds, to: content)
    assert(content.bounds.contains(frame))
    for label in [guide.path,guide.steps,guide.note] {
        assert(label.frame.width > 0 && label.frame.height >= label.fittingSize.height - 1)
    }
}
guide.select(.launch)
assert(guide.steps.stringValue.contains("약 1시간"))
assert(guide.steps.stringValue.contains("그래도 열기"))
assert(guide.note.stringValue.contains("손상"))
checkLayout()
guide.select(.files)
assert(guide.steps.stringValue.contains("파일 및 폴더"))
assert(guide.note.stringValue.contains("전체 디스크 접근"))
checkLayout()
assert(checks == 0)
guide.select(.voice)
assert(guide.steps.stringValue.contains("음성 인식"))
assert(guide.note.stringValue.contains("마이크 테스트 1"))
guide.windowDidBecomeKey(Notification(name: NSWindow.didBecomeKeyNotification))
assert(guide.note.stringValue.contains("마이크 테스트 2"))
checkLayout()
assert(links.isEmpty)
guide.openSettings()
assert(links == ["x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension"])
assert(guide.path.stringValue.contains("시스템 설정"))
assert(guide.path.stringValue.contains("직접"))
print("OK")
`);
 execFileSync('/usr/bin/swiftc',[resolve('apps/mac-launcher/PrivacyGuide.swift'),join(dir,'main.swift'),'-framework','AppKit','-o',join(dir,'check')],{stdio:'pipe'});
 assert.equal(execFileSync(join(dir,'check'),{encoding:'utf8',timeout:10000}).trim(),'OK');
});
