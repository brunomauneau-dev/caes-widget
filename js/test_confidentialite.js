// test_confidentialite.js — Données nominatives (nom, prénom, date de naissance, INE, adresse, téléphone, courriel) :
// jamais envoyées à Albert. Les calculs restent locaux ; ce qui part vers Albert (aperçu, synthèse, résultats repris dans
// la conversation, double lecture, infographies) passe par pourAlbert / messagesPourAlbert : chaque valeur d'une colonne
// nominative devient « [masqué] ». Avant : l'aperçu envoyait 12 lignes brutes, la synthèse et la double lecture les
// valeurs les plus fréquentes de chaque colonne (des prénoms et des noms de jeunes suivis, sur une table MLDS).
// Données fictives. node js/test_confidentialite.js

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


// ─── Table fictive de jeunes suivis (forme du suivi MLDS) ─────────────────────
const JEUNES = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, Identifiant: `J-2026-${String(i + 1).padStart(4, '0')}`,
  Nom: ['FICTIF', 'EXEMPLE', 'MAQUETTE', 'TEMOIN'][i % 4], Prenom: ['Camille', 'Yanis', 'Inès', 'Théo', 'Manon'][i % 5],
  Date_naissance: `2009-0${1 + (i % 9)}-1${i % 9}`, Sexe: i % 2 ? 'F' : 'M', Statut: ['Sorti sans solution', 'Scolarisé - absentéiste'][i % 2], Courriel: `jeune${i}@exemple.fr` }));
function ctxJeunes() { const c = makeCtx(); c.__v = JEUNES; c.__l = []; run(c, 'gristRecords = __v; gristTablesLiees = __l; setActiveSource("grist");'); return c; }
const c = ctxJeunes();
const NOMS = ['FICTIF', 'EXEMPLE', 'MAQUETTE', 'TEMOIN', 'Camille', 'Yanis', 'Inès', 'Théo', 'Manon', 'jeune3@exemple.fr', '2009-01-10'];
const fuite = t => NOMS.filter(n => String(t).includes(n));

await describe('Colonnes nominatives reconnues', () => {
  for (const h of ['Nom', 'NOM', 'Prenom', 'Prénom', 'Prénoms', 'Nom_eleve', 'Nom de naissance', "Nom d'usage", 'Date_naissance', 'Date de naissance', 'INE', 'Adresse', 'Téléphone', 'Tel', 'Courriel', 'Mail responsable 1', 'Prénom du jeune', 'E-mail'])
    assert(run(c, 'colonneNominative')(h), `« ${h} » : nominative`);
  for (const h of ["Nom de l'établissement", 'Nom_etablissement', 'Nombre de vœux', 'Etablissement', 'Identifiant', 'Commune', 'Dénomination', 'Sexe', 'Statut', 'Date_entree_suivi', 'Nominal', 'Agent_referent'])
    assert(!run(c, 'colonneNominative')(h), `faux positif : « ${h} » n'est pas nominative`);
});

await describe('Ce qui part vers Albert : aucune valeur nominative', () => {
  const t = run(c, 'getActiveQueryTables()[0]');
  const sans = run(c, 'tableSansNominatives')(t);
  assert(!sans.headers.some(h => ['Nom', 'Prenom', 'Date_naissance', 'Courriel'].includes(h)) && sans.headers.includes('Statut') && sans.headers.includes('Identifiant'), 'table pour Albert : colonnes nominatives retirées, les autres gardées');
  assert(!fuite(JSON.stringify(sans.objects)).length, 'lignes pour Albert : aucun nom, prénom, date de naissance ni courriel');
  // avant : synthèse de la table avec les valeurs fréquentes de chaque colonne
  const synth = run(c, 'buildFullTableSynthesis')(sans, 'fais une synthèse');
  assert(!fuite(synth).length, `synthèse automatique : aucune valeur nominative${fuite(synth).length ? ` (${fuite(synth).join(', ')})` : ''}`);
  // masquage de tout texte (résultats repris dans la conversation, question, etc.)
  const texte = 'Répartition par Prenom : Camille: 12, Yanis: 12. Jeune FICTIF né le 2009-01-10, contact jeune3@exemple.fr. Région Nouvelle-Aquitaine.';
  const m = run(c, 'pourAlbert')(texte);
  assert(!fuite(m).length && /\[masqué\]/.test(m), `pourAlbert : noms, dates et courriels masqués (${m.slice(0, 80)}…)`);
  assert(/Région Nouvelle-Aquitaine/.test(m) && /Répartition par Prenom/.test(m), 'faux positif : le reste du texte est intact (noms de colonnes compris)');
  const e = (() => { c.__q = 'répartition des jeunes par prénom'; run(c, 'window.__DATA_ENGINE_STATE = { lastPlan: null, lastExecution: null, history: [] }'); const p = run(c, 'detectDataEnginePlan(__q)'); return p ? run(c, 'runDataEnginePlan')(p, []) : null; })();
  const ctxRes = e ? run(c, 'dataEngineResultToContext')(e) : '';
  assert(e && fuite(ctxRes).length && !fuite(run(c, 'pourAlbert')(ctxRes)).length, 'résultat « par prénom » repris dans la conversation : masqué avant Albert (affiché en clair à l’agent seulement)');
  const msgs = run(c, 'messagesPourAlbert')([{ role: 'system', content: 'Données : Camille FICTIF' }, { role: 'user', content: 'Que devient Yanis ?' }]);
  assert(msgs.length === 2 && msgs.every(x => !fuite(x.content).length), 'messagesPourAlbert : chaque message masqué');
});

await describe('Double lecture par Albert : la requête ne contient aucun nom', async () => {
  for (const f of ['retours.js', 'verification.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), c, { filename: f });
  let corps = '';
  const fauxFetch = async (url, opt) => { corps = opt.body; return { ok: true, json: async () => ({ choices: [{ message: { content: '{"operation":"compter","filtres":[]}' } }] }) }; };
  const t = run(c, 'getActiveQueryTables()[0]');
  await run(c, 'demanderLectureAlbert')(['combien de jeunes prénommés Camille'], t, { fetchImpl: fauxFetch, endpoint: 'https://exemple.invalid' });
  assert(corps && !fuite(corps).length, `schéma et question envoyés : aucune valeur nominative${fuite(corps).length ? ` (${fuite(corps).join(', ')})` : ''}`);
  assert(/nominatif \(valeurs non transmises\)/.test(corps), 'le schéma dit que la colonne existe, sans ses valeurs');
});

await describe('Les calculs locaux ne changent pas', () => {
  c.__q = 'combien de filles'; run(c, 'window.__DATA_ENGINE_STATE = { lastPlan: null, lastExecution: null, history: [] }');
  const p = run(c, 'detectDataEnginePlan(__q)'); const e = p ? run(c, 'runDataEnginePlan')(p, []) : null;
  assert(e?.kind === 'count' && e.result.count === JEUNES.filter(j => j.Sexe === 'F').length, 'calcul sur la table des jeunes : inchangé (« combien de filles »)');
  const od = makeCtx(); od.__t = D.tableOpenData(D.openData(300, 7)); run(od, "defaultOpenDataTable = __t; defaultOpenDataState = 'ready';");
  assert(run(od, 'pourAlbert')('Lycée Montaigne, Bordeaux : 12 BTS') === 'Lycée Montaigne, Bordeaux : 12 BTS', 'open data (sans colonne nominative) : texte inchangé');
});

console.log(`\n${'─'.repeat(50)}\nRésultat : ${passed} ✓  ${failed} ✗  (${passed + failed} tests)`);
if (failed) process.exit(1);
