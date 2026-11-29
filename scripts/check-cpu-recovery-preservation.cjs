const fs=require('node:fs'),{execFileSync}=require('node:child_process'),assert=require('node:assert/strict');
const base=process.env.CPU_RECOVERY_BASE || 'b280a5842a6f7f08f964a1d902a81e1306eace90';
const readBase=file=>execFileSync('git',['show',`${base}:${file}`],{encoding:'utf8'}).replaceAll('\r\n','\n');
const read=file=>fs.readFileSync(file,'utf8').replaceAll('\r\n','\n');
const changed=execFileSync('git',['diff','--name-only',base,'HEAD'],{encoding:'utf8'}).trim().split('\n').filter(Boolean);
assert.equal(changed.filter(file=>/\.css$|^public\/|^content\/|^src\/app\/(?:layout|page)\.tsx$|^src\/app\/login\//.test(file)).length,0,'Current layout, fonts, text, media or login renderer changed');
const vocabulary='src/app/vocabulary/[level]/page.tsx';
assert.equal(read(vocabulary).replace('// The published catalog and guides change only with a new deployment.\nexport const revalidate = false;', 'export const revalidate = 86_400;'),readBase(vocabulary));
const dashboard='src/app/components/learning-dashboard.tsx';
const normalized=read(dashboard)
 .replace('import { runSingleFlight } from "../../lib/learning/single-flight";\n','')
 .replace('  const loadInFlight = useRef<Promise<void> | null>(null);\n  function load(manualRetry = false) {\n    return runSingleFlight(loadInFlight, () => performLoad(manualRetry));\n  }\n  async function performLoad(manualRetry: boolean) {','  async function load(manualRetry = false) {');
assert.equal(normalized,readBase(dashboard),'Dashboard rendering or learning interaction changed');
for(const file of changed.filter(file=>file.endsWith('.tsx'))) assert.ok([vocabulary,dashboard].includes(file),'Unexpected page renderer change: '+file);
console.log(JSON.stringify({base,unchangedFontsStylesContent:true,unchangedLoginRenderer:true,unchangedDashboardRendering:true,unchangedVocabularyRendering:true}));
