// test_mlds.js — Suivi de jeunes en tables Grist reliées (forme du suivi MLDS) : colonnes « Référence » (numéros de
// ligne), listes de références, chaînes (Jeune → Etablissement → Departement → Academie). Liens lus dans le document
// (_grist_Tables_column) ou déduits des noms ; numéros remplacés par la valeur lisible (identifiant pour une personne,
// jamais son nom) ; colonnes de même nom préfixées par leur chemin ; choix du chemin pour une valeur présente dans
// plusieurs colonnes (lieu avant personne suivie avant personnel ; sinon arrêt) ; expression exacte (« lycée
// professionnel ») ; « sortis du suivi » / « encore suivis ». Avant : aucune table reliée sur Jeunes (colonne « Nom »
// commune à Etablissements), « jeunes sortis du suivi » = tous les jeunes. Données fictives. node js/test_mlds.js

import fs from 'fs';
import vm from 'vm';
import { fileURLToPath } from 'url';
import path from 'path';
import * as D from './fixtures/donnees_simulees.mjs';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

let passed = 0, failed = 0;
function assert(condition, label) {
  if (condition) { console.log(`  ✓ ${label}`); passed++; }
  else { console.error(`  ✗ ${label}`); failed++; }
}
async function describe(label, fn) {
  console.log(`\n${label}`);
  try { await fn(); } catch (e) { console.error(`  ✗ erreur : ${e.stack || e.message}`); failed++; }
}

// ─── Widget chargé comme dans le navigateur (modules ensemble) ───────────────
function makeCtx() {
  const noopEl = () => null;
  const ctx = {
    console: { ...console, log() {}, warn() {}, info() {} },
    setTimeout: () => null, clearTimeout() {}, URLSearchParams, TextDecoder, TextEncoder,
    document: { getElementById: noopEl, querySelector: noopEl, querySelectorAll: () => [], addEventListener() {}, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }) },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: () => Promise.reject(new Error('hors ligne')),
    escapeHtml: s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
  };
  ctx.XLSX = { utils: { json_to_sheet: () => ({}), book_new: () => ({}), book_append_sheet() {}, sheet_to_csv: () => '' }, writeFile() {} };
  ctx.window = ctx; ctx.globalThis = ctx; ctx.selectedDocIds = new Set();
  vm.createContext(ctx);
  for (const f of ['config.js', 'knowledge.js', 'documents.js', 'planner.js', 'dataEngine.js', 'sessions.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f });
  }
  ctx.resetContextSilent = () => {};
  return ctx;
}
const run = (ctx, code) => vm.runInContext(code, ctx);
function ask(ctx, q) {
  run(ctx, 'window.__DATA_ENGINE_STATE = { lastPlan: null, lastExecution: null, history: [] }');
  ctx.__q = q;
  const plan = run(ctx, 'isDataEngineQuestion(__q)') ? run(ctx, 'detectDataEnginePlan(__q)') : null;
  return plan ? run(ctx, 'runDataEnginePlan')(plan, []) : null;
}



const S = D.suiviJeunes(300, 41), T = S.tables;
function ctxMlds(main, { meta = false, tables = T } = {}) {
  const c = makeCtx(); c.__v = tables[main]; c.__l = Object.keys(tables).filter(k => k !== main).map(k => ({ nom: k, objets: tables[k] })); c.__m = main; c.__r = meta ? S.refs : null;
  run(c, 'gristRecords = __v; gristTablesLiees = __l; gristTableCourante = __m; gristReferences = __r; setActiveSource("grist");');
  return c;
}
const val = e => !e ? null : e.kind === 'unresolved' ? 'arrêt' : e.kind === 'count' ? e.result.count : e.kind;
const etab = new Map(T.Etablissements.map(e => [e.id, e])), dep = new Map(T.Departements.map(d => [d.id, d])), aca = new Map(T.Academies.map(a => [a.id, a]));
const depJ = j => dep.get(etab.get(j.Etablissement)?.Departement)?.Departement, acaJ = j => aca.get(dep.get(etab.get(j.Etablissement)?.Departement)?.Academie)?.Academie;
const depAgent = j => dep.get(T.Agents[j.Agent_referent - 1].Departement)?.Departement;
const J = T.Jeunes, n = p => J.filter(p).length;

for (const meta of [false, true]) {
  const mode = meta ? 'liens lus dans Grist' : 'liens déduits des noms';
  await describe(`Tables reliées en chaîne (${mode})`, () => {
    const c = ctxMlds('Jeunes', { meta });
    const t = run(c, 'getActiveQueryTables()[0]');
    // avant : aucune table reliée (la colonne « Nom », commune à Jeunes et Etablissements, faisait échouer la liaison)
    for (const x of ['Etablissements', 'Departements', 'Academies', 'Motifs', 'Agents', 'Classes_origine']) assert(t.name.includes(x), `table ${x} reliée`);
    const j = t.objects.find(o => o.Identifiant === 'J-2025-0004'), b = J[3];
    assert(j.Etablissement === (b.Etablissement ? etab.get(b.Etablissement).Nom : ''), `numéro d'établissement remplacé par son nom (${j.Etablissement})`);
    assert(j.Motif_principal === T.Motifs[b.Motif_principal - 1].Libelle, 'motif : son libellé');
    assert(!b.Motifs_secondaires || JSON.stringify(t.objects.find(o => o.Identifiant === 'J-2025-0004').Motifs_secondaires) === JSON.stringify(b.Motifs_secondaires.slice(1).map(m => T.Motifs[m - 1].Libelle)), 'liste de références (« ["L", 3] ») : la liste des libellés');
    assert(t.objects.every(o => !Array.isArray(o.Motifs_secondaires) || o.Motifs_secondaires[0] !== 'L'), 'aucune liste encodée (« L ») ne reste');
    // chaîne : l'académie de l'établissement, par le département
    const ac = t.headers.find(h => /Academie$/.test(h) && t.objects.every((o, i) => !J[i].Etablissement || o[h] === acaJ(J[i])));
    assert(!!ac, `académie de l'établissement atteinte en chaîne (${ac})`);
    // deux départements (établissement, référent) : préfixés, aucun « Departement » pris au hasard
    assert(t.headers.includes('Etablissement_Departement') && t.headers.includes('Agent_referent_Departement'), 'colonnes de même nom préfixées par leur chemin');
    assert(t.objects.every(o => Object.keys(o).length === Object.keys(t.objects[0]).length), 'chaque ligne a toutes les colonnes (vides si la référence est vide)');
    if (meta) assert(t.objects.some(o => Array.isArray(o.Profils) && o.Profils.includes('MDPH')), 'liens lus dans Grist : « Profils » (liste de motifs) relié aussi');
  });
  await describe(`Les chiffres, par le bon chemin (${mode})`, () => {
    const c = ctxMlds('Jeunes', { meta });
    // 30 % des référents sont d'un autre département : le département du jeune est celui de son établissement
    assert(n(j => depJ(j) !== depAgent(j) && j.Etablissement) > 20, 'données : référents d’un autre département (cas à départager)');
    assert(val(ask(c, 'combien de jeunes en Gironde')) === n(j => depJ(j) === 'Gironde'), 'jeunes en Gironde : département de l’établissement (pas du référent)');
    assert(val(ask(c, "combien de jeunes dont le référent est en Gironde")) === n(j => depAgent(j) === 'Gironde'), '« dont le référent est en Gironde » : le chemin nommé');
    assert(val(ask(c, "combien de jeunes dans l'académie de Limoges")) === n(j => acaJ(j) === 'Limoges'), '« académie de Limoges » : l’académie (pas la commune de Limoges)');
    assert(val(ask(c, 'combien de jeunes en lycée professionnel')) === n(j => etab.get(j.Etablissement)?.Type === 'Lycée professionnel'), '« lycée professionnel » : le type d’établissement (avant : voie pro + nom contenant lycée)');
    const r = ask(c, 'nombre de jeunes par département');
    const att = {}; J.forEach(j => { const d = depJ(j); if (d) att[d] = (att[d] || 0) + 1; });
    assert(r && (r.result.rows || []).every(x => att[x.value] === x.count) && r.result.rows.length === Object.keys(att).length, 'par département : les noms de départements de l’établissement (pas les codes)');
    // avant : « sortis » ressemblait au nom de la colonne et TOUS les jeunes étaient comptés
    assert(val(ask(c, 'combien de jeunes sortis du suivi')) === n(j => j.Date_sortie_suivi), 'sortis du suivi : date de sortie renseignée (avant : tous les jeunes)');
    assert(val(ask(c, 'combien de jeunes encore suivis')) === n(j => !j.Date_sortie_suivi), 'encore suivis : date de sortie vide');
    assert(val(ask(c, 'combien de filles sorties du suivi')) === n(j => j.Sexe === 'F' && j.Date_sortie_suivi), 'filles sorties du suivi');
    const s = ask(c, 'nombre de jeunes par situation de sortie');
    assert(s && (s.result.rows || []).every(x => x.count === n(j => j.Situation_sortie === x.value)), 'faux positif : « par situation de sortie » n’ajoute pas de filtre');
  });
}

await describe('Valeur dans deux colonnes du même rang qui ne disent pas la même chose : arrêt', () => {
  // un second lien vers Etablissements (établissement d'accueil) : « à Dax » peut désigner l'un ou l'autre
  const tables = { ...T, Jeunes: T.Jeunes.map((j, i) => ({ ...j, Etablissement_accueil: 1 + ((i * 5) % T.Etablissements.length) })) };
  const c = ctxMlds('Jeunes', { tables });
  assert(val(ask(c, 'combien de jeunes à Dax')) === 'arrêt', '« à Dax » : établissement ou établissement d’accueil ? arrêt (jamais la première colonne trouvée)');
  const acc = tables.Jeunes.filter(j => etab.get(j.Etablissement_accueil)?.Commune === 'Dax').length;
  assert(val(ask(c, "combien de jeunes dont l'établissement d'accueil est à Dax")) === acc, 'la question nomme le chemin : calculé');
});

await describe('Une personne reliée : son identifiant, jamais son nom', () => {
  const c = ctxMlds('Activites', { meta: true });
  const t = run(c, 'getActiveQueryTables()[0]');
  assert(t.objects.every(o => !o.Jeune || /^J-2025-\d{4}$/.test(o.Jeune)), 'Jeune : son identifiant (« J-2025-0001 »)');
  assert(t.objects[0].Type === T.Types_activite[T.Activites[0].Type - 1].Libelle, 'type d’action : son libellé');
  const agent = T.Agents[T.Activites[0].Agent - 1];
  const texte = `Action de ${t.objects[0].Agent} pour ${t.objects[0].Jeune}.`;
  const m = run(c, 'pourAlbert')(texte);
  assert(!m.includes(agent.Nom) && !m.includes(agent.Prenom) && m.includes(t.objects[0].Jeune), `vers Albert : le nom de l'agent masqué, l'identifiant du jeune gardé (${m})`);
  const jeuneNoms = new Set(T.Jeunes.flatMap(j => [j.Nom]));
  assert(!t.objects.some(o => jeuneNoms.has(o.Jeune)), 'la colonne Jeune ne contient aucun nom');
});

await describe('Faux positifs : tables sans référence inchangées', () => {
  const od = makeCtx(); od.__t = D.tableOpenData(D.openData(400, 7)); run(od, "defaultOpenDataTable = __t; defaultOpenDataState = 'ready';");
  assert(!run(od, 'getActiveQueryTables()[0]').routes, 'open data : aucun chemin de colonnes');
  const r = run(od, 'referencesDeduites')([{ id: 1, Annee: 2024, Note: 12 }, { id: 2, Annee: 2025, Note: 15 }], { Annees: [{ id: 1, A: 'x' }] });
  assert(!Object.keys(r).length, 'nombres qui ne sont pas des numéros de ligne existants : pas une référence');
});

console.log(`\n${'─'.repeat(50)}\nRésultat : ${passed} ✓  ${failed} ✗  (${passed + failed} tests)`);
if (failed) process.exit(1);
