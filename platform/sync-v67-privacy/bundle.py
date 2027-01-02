from pathlib import Path
p=Path(__file__).resolve().parent
sync=(p/'source/sync.js').read_text().replace('export async function handleSync','async function handleSync')
privacy=(p/'source/privacy-erase.js').read_text().replace('export async function privacyBlocked','async function privacyBlocked').replace('export async function handlePrivacy','async function handlePrivacy')
index=(p/'source/index.js').read_text()
index='\n'.join(x for x in index.splitlines() if not x.startswith('import '))
index=index.replace('const reply=','const indexReply=').replace('reply(','indexReply(')
(p/'worker-v67-privacy.js').write_text(sync+'\nconst {handlePrivacy,privacyBlocked}=(()=>{\n'+privacy+'\nreturn {handlePrivacy,privacyBlocked};\n})();\n'+index+'\n')
