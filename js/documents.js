/* documents.js — Requêtes locales Grist, extraction de données, export
   Dépend de : config.js, knowledge.js */


/* ═══════════════════════ MOTEUR DE REQUÊTES EXCEL LOCAL ═══════════════════════
   Objectif : faire les comptages/filtrages en JavaScript sur les lignes Excel
   brutes, puis envoyer à Albert un résultat déjà calculé. Le LLM rédige ; il ne
   compte pas. */
function normalizeText(v) {
  return String(v ?? '')
    // Ligatures avant NFD : sinon « vœux » devient « v ux » et n'est plus reconnu
    .replace(/œ/g, 'oe').replace(/Œ/g, 'OE').replace(/æ/g, 'ae').replace(/Æ/g, 'AE')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’']/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function tokensOf(v) {
  return normalizeText(v).split(' ').filter(t => t.length >= 2);
}

function valueLooksMentioned(value, questionNorm) {
  const valNorm = normalizeText(value);
  if (!valNorm || valNorm.length < 2) return false;
  if (questionNorm.includes(valNorm)) return true;
  const toks = tokensOf(value).filter(t => !['oui','non','avec','sans','pour','dans','des','les','une','du'].includes(t));
  if (toks.length >= 2 && toks.every(t => questionNorm.includes(t))) return true;
  return false;
}

function findBestColumn(headers, regexes, avoidRegexes = []) {
  const candidates = headers
    .filter(Boolean)
    .map(h => ({ h, n: normalizeText(h) }))
    .filter(x => regexes.some(r => r.test(x.n)))
    .filter(x => !avoidRegexes.some(r => r.test(x.n)));
  if (!candidates.length) return null;
  candidates.sort((a, b) => {
    const score = x =>
      (/(accueil|acceptee|accept e|etablissement)/.test(x.n) ? 4 : 0) +
      (/(formation|academie|departement|region|specialite|mention|groupe)/.test(x.n) ? 2 : 0) -
      (/(scolarite|origine|lycee)/.test(x.n) ? 3 : 0);
    return score(b) - score(a);
  });
  return candidates[0].h;
}

function detectTargetColumn(headers, questionNorm) {
  if (/\bacademie\b/.test(questionNorm)) {
    return findBestColumn(headers, [/academie/], [/scolarite|origine|lycee/]);
  }
  if (/\bdepartement\b/.test(questionNorm)) {
    return findBestColumn(headers, [/departement/], [/scolarite|origine|lycee/]);
  }
  if (/\bregion\b/.test(questionNorm)) {
    return findBestColumn(headers, [/region/], [/scolarite|origine|lycee/]);
  }
  if (/formation|filiere|specialite|mention|orientation|groupe/.test(questionNorm)) {
    return findBestColumn(headers, [/grands? groupes?.*formation|formation.*accueil|specialite|mention|filiere/], []);
  }
  return null;
}


function isGenericGristField(name) {
  return /^(id|manualSort|A|B|C|D|E|F|G|H|I|J|K|L|M|N|O|P|Q|R|S|T|U|V|W|X|Y|Z|AA|AB|AC|AD|AE|AF|AG|AH|AI|AJ|AK|AL|AM|AN|AO|AP|AQ|AR|AS|AT|AU|AV|AW|AX|AY|AZ)$/.test(String(name));
}

// v27.5.71 — une copie de l'open data Parcoursup (table Grist, fichier importé) : une ligne = une formation, avec ses
// effectifs (capacité, candidats). Avant : « nombre de places en CPGE à Bordeaux » y comptait les formations (2) au lieu
// d'additionner les places (91), car seul l'open data chargé par le widget portait cette information.
function uniteDesLignes(headers) {
  const h = (headers || []).map(x => normalizeText(String(x || '')));
  const capacite = h.some(x => /capacit/.test(x));
  const effectifs = h.some(x => /effectif total des candidats pour une formation|effectif total des candidats ayant/.test(x));
  return capacite && effectifs ? 'formation' : undefined;
}
// v27.5.84 — tableau déjà calculé (une ligne = un département, un lycée, une formation… avec « Nombre de candidats »,
// « Admis ») : les personnes sont dans des colonnes chiffrées, pas dans les lignes. Avant : « combien de candidats »
// comptait les lignes (6 départements) au lieu d'additionner la colonne.
const COLONNE_EFFECTIF_RE = /^(?:(?:nombre|nb|effectifs?)(?: total)?(?: de| d| des)? )?(?:candidat(?:e)?s?|eleves?|admis(?:es)?|inscrit(?:e)?s?|lyceen(?:ne)?s?|boursiers?|apprentis?|etudiant(?:e)?s?)\b/;
function colonnesEffectifs(headers, objects) {
  const objs = (objects || []).slice(0, 400);
  return (headers || []).filter(h => {
    const n = normalizeText(String(h || ''));
    if (!COLONNE_EFFECTIF_RE.test(n) || /\b(taux|pourcentage|part|moyenne?|ratio|rang|code)\b|%/.test(n)) return false;
    const vals = objs.map(o => o?.[h]).filter(v => v !== '' && v !== null && v !== undefined);
    if (!(vals.length >= Math.max(2, objs.length * 0.6) && vals.every(v => typeof v === 'number' || /^\s*-?\d[\d\s\u00a0\u202f]*([.,]\d+)?\s*$/.test(String(v))))) return false;
    // une colonne d'état codée 1 / 0 (« Boursier », « Admis ») décrit une personne, ce n'est pas un effectif
    return vals.some(v => Number(String(v).replace(/[\s\u00a0\u202f]/g, '').replace(',', '.')) > 1);
  });
}
// v27.5.98 — base d'affectation (une ligne = un vœu) : la colonne qui identifie l'élève se répète. « Combien d'élèves »
// compte alors des élèves DIFFÉRENTS, pas des lignes (un élève a plusieurs vœux).
const ID_ELEVE_RE = /^(?:identifiant|id|numero|num|n|no|ine)(?: national)?(?: de l| du| d)? (?:eleve|candidat|candidate|jeune)s?$|^ine$/;
function colonneIdentifiantEleve(headers) {
  return (headers || []).find(x => ID_ELEVE_RE.test(normalizeText(String(x || '').replace(/_/g, ' ')))) || null;
}
// v27.5.32 — mot pour une ligne d'une table de vœux ou d'événements (« vœu », « action ») : celui de la table s'il est connu
function motUnite(table, n) {
  const u = table && table.uniteLignes;
  return u ? (n > 1 ? u.p : u.s) : (n > 1 ? 'vœux' : 'vœu');
}
// unité d'une table d'événements d'après son nom dans Grist (« Activites » → action, « Entretiens » → entretien)
const _UNITES_TABLE = { activite: { s: 'action', p: 'actions', mots: ['action', 'activite', 'intervention'] }, action: { s: 'action', p: 'actions', mots: ['action', 'activite', 'intervention'] },
  intervention: { s: 'intervention', p: 'interventions', mots: ['intervention', 'action'] }, entretien: { s: 'entretien', p: 'entretiens', mots: ['entretien'] },
  rendez: { s: 'rendez-vous', p: 'rendez-vous', mots: ['rendez', 'rdv'] }, parcour: { s: 'parcours', p: 'parcours', mots: ['parcours'] }, absence: { s: 'absence', p: 'absences', mots: ['absence'] },
  inscription: { s: 'inscription', p: 'inscriptions', mots: ['inscription'] }, evenement: { s: 'événement', p: 'événements', mots: ['evenement'] } };
function uniteDeTable(nom) {
  const m = _motsNom(nom);
  if (!m.length) return null;
  const u = _UNITES_TABLE[m[0]] || _UNITES_TABLE[m[0].replace(/s$/, '')];
  if (u) return u;
  const s = String(nom).replace(/_/g, ' ').toLowerCase();
  return { s: s.replace(/s$/, ''), p: s, mots: [m[0]] };
}
function avecUnite(t) {
  if (t && !t.rowUnit) {
    const u = uniteDesLignes(t.headers);
    if (u) t.rowUnit = u;
    else if (colonnesEffectifs(t.headers, t.objects).length) t.rowUnit = 'agregat';
    else {
      const cle = colonneIdentifiantEleve(t.headers);
      const objs = t.objects || [];
      if (cle && objs.length > 1) {
        const distinct = new Set(objs.map(o => String(o?.[cle] ?? '').trim()).filter(Boolean)).size;
        if (distinct && distinct < objs.length * 0.95) { t.rowUnit = 'voeu'; t.cleEleve = cle; }
      }
    }
  }
  return t;
}

/* v27.5.98 — Tables liées d'un document Grist (base d'affectation : Voeux + Eleves + Offre). Le widget est posé sur
   une table ; les autres tables du document (lues si le widget a l'accès au document) lui ajoutent leurs colonnes,
   par une colonne commune dont les valeurs sont uniques dans la table liée (Identifiant élève, Code vœu…).
   Une colonne « Référence » (numéro de ligne de la table liée) est reconnue aussi. Rien n'est écrit dans Grist. */
let gristTablesLiees = [];        // [{ nom, objets }] — lues par albert.js (grist.docApi)
let gristTableCourante = '';      // v27.5.31 — identifiant de la table du widget (ex. « Activites »)
let gristReferences = null;       // v27.5.31 — { Table: { colonne: { cible, liste, affiche } } } lu dans Grist (_grist_Tables_column)
let gristLiaisonEtat = '';        // '' | 'ok' | 'refusee'
function lignesDepuisColonnes(data) {
  const cols = Object.keys(data || {});
  if (!cols.length) return [];
  const n = (data.id || data[cols[0]] || []).length;
  const out = new Array(n);
  for (let i = 0; i < n; i++) { const o = {}; cols.forEach(c => { o[c] = data[c][i]; }); out[i] = o; }
  return out;
}
/* ═══════════════════════ v27.5.30 — DONNÉES NOMINATIVES : jamais envoyées à Albert ═══════════════════════
   Suivi de jeunes (MLDS), fichiers de candidats : nom, prénom, date de naissance, INE, adresse, téléphone, courriel.
   Les calculs du widget restent locaux ; ce qui part vers Albert (aperçu, synthèse, résultats repris dans la conversation,
   double lecture, infographies) est filtré : chaque valeur d'une colonne nominative est remplacée par « [masqué] ». */
const _NOMINATIF_RE = /^(?:noms?|prenoms?|nom (?:de |d )?(?:naissance|usage|famille|jeune fille)|nom (?:et )?prenoms?|prenoms? (?:et )?nom|date (?:de )?naissance|naissance|lieu (?:de )?naissance|ine|numero ine|identifiant national(?: eleve)?|adresses?(?: postale| mail| electronique)?|telephone|tel|portable|mobile|e ?mail|courriel|mail|nir|numero (?:de )?securite sociale)(?: (?:de l |du |de la |des )?(?:eleves?|jeunes?|candidats?|candidates?|responsables?|parents?|representants?|legal|legaux|agents?|referents?|1|2))*$/;
// v27.5.31 — aussi préfixée par une colonne de référence (« Agent_referent_Nom », « Jeune_Prenom »), créée par les jointures
const _NOMINATIF_FIN_RE = /(?:^| )(?:noms?|prenoms?|date (?:de )?naissance|ine|courriel|e ?mail|telephone)$/;
const _PREFIXE_LIEU_RE = /^(?:etablissements?|structures?|organismes?|dispositifs?|formations?|lycees?|colleges?|communes?|villes?|bassins?|departements?|academies?|regions?|types?|motifs?|classes?|ecoles?|cfa|centres?)\b/;
function colonneNominative(h) {
  const n = normalizeText(String(h ?? '').replace(/_/g, ' ')).replace(/\s+/g, ' ').trim();
  if (!n) return false;
  if (_NOMINATIF_RE.test(n)) return true;
  // « Etablissement_Nom » : le nom d'un établissement, pas d'une personne
  return _NOMINATIF_FIN_RE.test(n) && !_PREFIXE_LIEU_RE.test(n) && n.split(' ').length <= 4;
}
function colonnesNominatives(table) {
  return (table?.headers || Object.keys(table?.objects?.[0] || {})).filter(colonneNominative);
}
// la table sans ses colonnes nominatives (pour un aperçu ou une synthèse destinés à Albert)
function tableSansNominatives(table) {
  const noms = new Set(colonnesNominatives(table));
  if (!table || !noms.size) return table;
  const headers = (table.headers || []).filter(h => !noms.has(h));
  return { ...table, headers, objects: (table.objects || []).map(r => { const o = {}; Object.keys(r || {}).forEach(k => { if (!noms.has(k)) o[k] = r[k]; }); return o; }), _nominativesRetirees: [...noms] };
}
let _masqueMemo = null;
// remplace dans un texte chaque valeur des colonnes nominatives des tables actives (correspondance exacte, mots entiers)
function masquerNominatif(texte, tables) {
  const t = String(texte ?? '');
  const liste = (tables || []).filter(Boolean);
  if (!t || !liste.length) return t;
  const cle = liste.map(x => `${x.name}:${(x.objects || []).length}`).join('|');
  if (!_masqueMemo || _masqueMemo.cle !== cle) {
    const vals = new Set();
    liste.forEach(tb => colonnesNominatives(tb).forEach(c => (tb.objects || []).forEach(r => {
      const v = r?.[c];
      (Array.isArray(v) ? v : [v]).forEach(x => { const s = String(x ?? '').trim(); if (s.length >= 2 && !(/^\d+$/.test(s) && s.length < 6)) vals.add(s); });
    })));
    const tri = [...vals].sort((a, b) => b.length - a.length).slice(0, 20000);
    const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // découpe en paquets : une seule expression géante est lente
    const re = [];
    for (let i = 0; i < tri.length; i += 500) re.push(new RegExp(`(?<![\\p{L}\\d])(?:${tri.slice(i, i + 500).map(esc).join('|')})(?![\\p{L}\\d])`, 'gu'));
    _masqueMemo = { cle, re };
  }
  return _masqueMemo.re.reduce((acc, r) => acc.replace(r, '[masqué]'), t);
}
// texte prêt à partir vers Albert : valeurs nominatives des sources actives masquées
function pourAlbert(texte) {
  let tables = [];
  try { tables = (typeof getActiveQueryTables === 'function' ? getActiveQueryTables() : []) || []; } catch (e) { tables = []; }
  return masquerNominatif(texte, tables);
}
// corps de requête vers Albert : chaque message passé par pourAlbert
function messagesPourAlbert(messages) {
  return (messages || []).map(m => (m && typeof m.content === 'string') ? { ...m, content: pourAlbert(m.content) } : m);
}

// v27.5.29 — colonne Référence nommée d'après la table visée (« Etablissement » → table « Etablissements ») : Grist n'y
// garde que le numéro de ligne. Renvoie le nom de cette colonne, ou null.
function colonneVersTable(cols, tableId) {
  const n = x => normalizeText(String(x || '').replace(/_/g, ' ')).replace(/\s+/g, '').replace(/s$/, '');
  const cible = n(tableId);
  return cible.length >= 3 ? ([...cols].find(c => n(c) === cible) || null) : null;
}
function joindreTablesLiees(objets, liees) {
  const jointures = [];
  if (!Array.isArray(objets) || !objets.length || !Array.isArray(liees) || !liees.length) return { objets, jointures };
  const pris = new Set(Object.keys(objets[0]));
  let res = objets;
  for (const t of liees) {
    const lignes = (t && t.objets) || [];
    if (!lignes.length) continue;
    const colsU = Object.keys(lignes[0]).filter(f => f !== 'id' && f !== 'manualSort');
    // clé : colonne présente dans les deux tables, à valeurs uniques (et remplies) dans la table liée
    // v27.5.31 — et qui relie vraiment au moins la moitié des lignes (« Nom » présent dans Jeunes et Etablissements : non)
    const _taux = c => { const ks = new Set(lignes.map(r => String(r[c]).trim())); const ids = new Set(lignes.map(r => r.id)); return res.filter(o => { const v = _idRef(o?.[c]); return ks.has(String(v ?? '').trim()) || (typeof v === 'number' && ids.has(v)); }).length / res.length; };
    const cle = colsU.find(c => {
      if (!pris.has(c)) return false;
      const vals = lignes.map(r => String(r?.[c] ?? '').trim());
      return vals.every(Boolean) && new Set(vals).size === vals.length && _taux(c) >= 0.5;
    });
    if (!cle) {
      // référence sans colonne commune : la colonne porte le nom de la table et contient ses numéros de ligne
      const ref = colonneVersTable(pris, t.nom);
      const parId = new Map(lignes.map(r => [r.id, r]));
      if (!ref || !parId.size) continue;
      const texte = colsU.find(c => lignes.every(r => typeof r[c] === 'string' && r[c].trim())) || null; // nom affiché à la place du numéro
      const ajout = colsU.filter(c => !pris.has(c));
      let trouves = 0;
      const essai = res.map(o => {
        let v = o?.[ref];
        if (v && typeof v === 'object' && 'id' in v) v = v.id;
        const r = typeof v === 'number' ? parId.get(v) : null;
        if (!r) return o;
        trouves++;
        const n = { ...o };
        if (texte) n[ref] = r[texte];
        ajout.forEach(c => { n[c] = r[c]; });
        return n;
      });
      if (trouves < res.length * 0.5) continue;
      res = essai;
      ajout.forEach(c => pris.add(c));
      jointures.push({ table: t.nom, cle: ref, colonnes: ajout, trouves, reference: true });
      continue;
    }
    const parCle = new Map(lignes.map(r => [String(r[cle]).trim(), r]));
    const parId = new Map(lignes.map(r => [r.id, r]));
    const ajout = colsU.filter(c => c !== cle && !pris.has(c));
    let trouves = 0;
    const essai = res.map(o => {
      let v = o?.[cle];
      if (v && typeof v === 'object' && 'id' in v) v = v.id;      // référence développée par Grist
      let r = parCle.get(String(v ?? '').trim()), base = o;
      if (!r && typeof v === 'number' && parId.has(v)) { r = parId.get(v); base = { ...o, [cle]: r[cle] }; } // colonne Référence
      if (!r) return base;
      trouves++;
      const n = { ...base };
      ajout.forEach(c => { n[c] = r[c]; });
      return n;
    });
    if (trouves < res.length * 0.5) continue; // pas vraiment liée : on n'ajoute rien
    res = essai;
    ajout.forEach(c => pris.add(c));
    jointures.push({ table: t.nom, cle, colonnes: ajout, trouves });
  }
  return { objets: res, jointures };
}
/* ═══════════════════════ v27.5.31 — RÉFÉRENCES GRIST (tables reliées en chaîne) ═══════════════════════
   Suivi MLDS : Activites → Jeune → Etablissement → Departement → Academie ; Jeunes → Motif_principal (→ Motifs),
   Motifs_secondaires (liste de références), Agent_referent (→ Agents)… Grist ne garde dans ces colonnes que des
   numéros de ligne. Les liens viennent de Grist (type « Ref:Table » de chaque colonne) quand le widget peut les lire,
   sinon du nom de la colonne (vérifié : les numéros doivent exister dans la table visée). Le numéro est remplacé par la
   valeur lisible ; les colonnes de la table visée sont ajoutées (préfixées par la colonne de référence en cas de
   doublon de nom), en suivant la chaîne sur 3 niveaux au plus. */
const _singulier = w => w.length > 3 ? w.replace(/(?:x|s)$/, '') : w;
const _motsNom = x => normalizeText(String(x || '').replace(/_/g, ' ')).split(' ').filter(Boolean).map(_singulier);
const _listeRef = v => Array.isArray(v) ? (v[0] === 'L' ? v.slice(1) : v) : null;
const _idRef = v => (v && typeof v === 'object' && !Array.isArray(v) && 'id' in v) ? v.id : v;
// liens déduits des noms : « Motif_principal » → Motifs, « Agent_referent » → Agents, « Type » → Types_activite
function referencesDeduites(objets, tables) {
  const out = {};
  if (!Array.isArray(objets) || !objets.length) return out;
  const noms = Object.keys(tables || {});
  Object.keys(objets[0]).filter(c => c !== 'id' && c !== 'manualSort').forEach(c => {
    const vals = objets.map(r => r?.[c]);
    const liste = vals.some(v => Array.isArray(v));
    const ids = vals.flatMap(v => liste ? (_listeRef(v) || []) : [_idRef(v)]).filter(v => v !== null && v !== undefined && v !== '' && v !== 0);
    if (!ids.length || ids.some(v => typeof v !== 'number' || !Number.isInteger(v))) return;
    const mc = _motsNom(c);
    const exacte = noms.filter(t => _motsNom(t).join(' ') === mc.join(' '));
    const premier = noms.filter(t => _motsNom(t)[0] === mc[0]);
    const exactePremier = premier.filter(t => _motsNom(t).length === 1);
    const cible = exacte.length === 1 ? exacte[0] : premier.length === 1 ? premier[0] : exactePremier.length === 1 ? exactePremier[0] : null;
    if (!cible) return;
    const parId = new Set((tables[cible] || []).map(r => r.id));
    if (ids.filter(v => parId.has(v)).length < ids.length * 0.9) return; // des numéros qui n'existent pas : pas une référence
    out[c] = { cible, liste };
  });
  return out;
}
// colonne lisible d'une table (« Libelle », « Nom », « Departement »…) : celle de Grist, sinon la 1re colonne de texte
// table de personnes (« Jeunes », « Agents », « Eleves ») : on montre l'identifiant, jamais le nom ; à défaut « Prénom NOM »
// (masqué avant tout envoi à Albert). Autre table (« Etablissements », « Motifs ») : « Nom », « Libelle »… conviennent.
const _TABLE_PERSONNES_RE = /^(?:jeune|eleve|candidat|agent|personne|responsable|usager|beneficiaire|stagiaire|apprenti|referent|utilisateur|membre|contact|etudiant|salarie|parent|famille)\b/;
const _PRENOM_NOM = '\u0001prenom_nom';
function _colonneAffichee(lignes, nom, imposee) {
  if (imposee && lignes.some(r => imposee in r)) return imposee;
  const cols = Object.keys(lignes[0] || {}).filter(c => c !== 'id' && c !== 'manualSort');
  const texte = cols.filter(c => lignes.every(r => r[c] === null || r[c] === undefined || r[c] === '' || typeof r[c] === 'string') && lignes.some(r => typeof r[c] === 'string' && r[c].trim()));
  const sing = _motsNom(nom).join(' ');
  if (_TABLE_PERSONNES_RE.test(sing)) {
    const id = texte.find(c => /^(?:identifiant|id|code|matricule|numero|reference)\b/.test(_motsNom(c).join(' ')) && !colonneNominative(c));
    if (id) return id;
    if (cols.some(c => /^nom$/.test(_motsNom(c).join(' '))) && cols.some(c => /^prenom$/.test(_motsNom(c).join(' ')))) return _PRENOM_NOM;
    return texte.find(c => !colonneNominative(c)) || null;
  }
  return texte.find(c => _motsNom(c).join(' ') === sing) || texte.find(c => /^(?:libelle|intitule|denomination|nom|identifiant|motif|classe)\b/.test(_motsNom(c).join(' ')))
    || texte[0] || null;
}
function enrichirParReferences(objets, nomTable, tables, refs, chemin = [], memo = new Map()) {
  const jointures = [];
  const mesRefs = (refs && refs[nomTable]) || {};
  if (!Array.isArray(objets) || !objets.length || !Object.keys(mesRefs).length || chemin.length >= 4) return { objets, jointures };
  // listes encodées par Grist (« ["L", 3] ») : des listes simples
  let res = objets.map(r => { const o = { ...r }; Object.keys(o).forEach(k => { if (Array.isArray(o[k]) && o[k][0] === 'L') o[k] = o[k].slice(1); }); return o; });
  const propres = new Set(objets.flatMap(r => Object.keys(r)));
  // 1er passage : tables visées, enrichies elles-mêmes (en chaîne), et leurs colonnes
  const etapes = [];
  for (const [col, ref] of Object.entries(mesRefs)) {
    const cible = ref.cible;
    if (!tables[cible] || !tables[cible].length || cible === nomTable || chemin.includes(cible)) continue;
    const cleMemo = `${cible}|${[...chemin, nomTable].join('>')}`;
    if (!memo.has(cleMemo)) memo.set(cleMemo, enrichirParReferences(tables[cible], cible, tables, refs, [...chemin, nomTable], memo));
    const lignes = memo.get(cleMemo).objets;
    // tables atteintes plus loin dans la chaîne (Etablissement → Departement → Academie) : notées aussi
    memo.get(cleMemo).jointures.forEach(j => { if (!jointures.some(x => x.table === j.table)) jointures.push({ ...j, indirecte: true, colonnes: [] }); });
    // colonne lisible choisie sur la table d'origine (pas sur les colonnes ajoutées par la chaîne)
    const affiche = _colonneAffichee(tables[cible], cible, ref.affiche);
    const cles = ref.liste ? [] : [...new Set(lignes.flatMap(r => Object.keys(r)))].filter(c => c !== 'id' && c !== 'manualSort' && c !== affiche);
    etapes.push({ col, ref, cible, lignes, affiche, cles });
  }
  // noms : une colonne présente dans plusieurs tables visées (ou déjà dans la table) est préfixée PARTOUT par sa colonne
  // de référence (« Agent_Departement », « Jeune_Departement ») : aucun choix au hasard d'une version « sans préfixe »
  const compte = new Map();
  etapes.forEach(e => e.cles.forEach(c => compte.set(c, (compte.get(c) || 0) + 1)));
  // un nom sans préfixe qui serait aussi le nom préfixé d'une autre colonne (« Etablissement_Departement » venu de Jeune
  // et « Etablissement » + « Departement ») est préfixé lui aussi : chaque nom dit son chemin
  const aPrefixer = new Set([...compte].filter(([c, k]) => k > 1 || propres.has(c)).map(([c]) => c));
  let change = true;
  while (change) {
    change = false;
    const prefixes = new Set(etapes.flatMap(e => e.cles.filter(c => aPrefixer.has(c)).map(c => `${e.col}_${c}`)));
    etapes.forEach(e => e.cles.forEach(c => { if (!aPrefixer.has(c) && prefixes.has(c)) { aPrefixer.add(c); change = true; } }));
  }
  const pris = new Set(propres);
  etapes.forEach(e => {
    e.noms = new Map();
    e.cles.forEach(c => { let n = aPrefixer.has(c) ? `${e.col}_${c}` : c; let k = 2; while (pris.has(n)) n = `${e.col}_${c}_${k++}`; e.noms.set(c, n); pris.add(n); });
  });
  // 2e passage : valeurs
  for (const e of etapes) {
    const parId = new Map(e.lignes.map(r => [r.id, r]));
    const _pn = r => { const c = Object.keys(r); const p = c.find(x => /^prenom$/.test(_motsNom(x).join(' '))), n = c.find(x => /^nom$/.test(_motsNom(x).join(' '))); return `${r[p] ?? ''} ${r[n] ?? ''}`.trim(); };
    const valeur = r => e.affiche === _PRENOM_NOM ? _pn(r) : e.affiche ? r[e.affiche] : r.id;
    if (e.ref.liste) {
      // liste de références (« Motifs_secondaires ») : la liste des valeurs lisibles
      res.forEach(o => { const l = _listeRef(o[e.col]); if (l) o[e.col] = l.map(id => { const r = parId.get(id); return r ? valeur(r) : null; }).filter(v => v !== null && v !== undefined && v !== ''); });
      jointures.push({ table: e.cible, cle: e.col, colonnes: [], reference: true, liste: true });
      continue;
    }
    let trouves = 0, avecId = 0;
    res.forEach(o => {
      const id = _idRef(o[e.col]);
      const r = (id === null || id === undefined || id === '' || id === 0) ? null : parId.get(id);
      if (id !== null && id !== undefined && id !== '' && id !== 0) avecId++;
      // chaque ligne reçoit toutes les colonnes (vides si la référence est vide ou inconnue)
      e.cles.forEach(c => { o[e.noms.get(c)] = r ? r[c] : ''; });
      if (!r) { if (!id) o[e.col] = ''; return; }
      trouves++;
      o[e.col] = valeur(r);
    });
    jointures.push({ table: e.cible, cle: e.col, colonnes: [...e.noms.values()], trouves, avecId, reference: true });
  }
  return { objets: res, jointures };
}
// v27.5.31 — chemin de chaque colonne ajoutée : 0 = colonne de la table, 1 = par un lieu (Etablissement), 2 = par la
// personne suivie (Jeune, Eleve), 3 = par le personnel (Agent, référent). Sert à choisir entre « Etablissement_Departement »
// et « Agent_referent_Departement » quand une valeur (« Gironde ») est dans les deux.
const _TABLE_PERSONNEL_RE = /^(?:agent|referent|utilisateur|membre|conseiller|personnel|enseignant|professeur|psychologue|coordonnateur|formateur|tuteur)\b/;
function routesDesColonnes(headers, jointures, propres) {
  if (!(jointures || []).some(j => j.reference && !j.liste)) return null; // tables reliées par une colonne commune : sans objet
  const r = {};
  const siennes = new Set((propres || []).flatMap(o => Object.keys(o || {})));
  (headers || []).forEach(h => { r[h] = { niveau: siennes.has(h) ? 0 : 1, ref: null }; });
  (jointures || []).filter(j => !j.indirecte && !j.liste && j.reference).forEach(j => {
    const sing = _motsNom(j.table).join(' ');
    const niveau = _TABLE_PERSONNEL_RE.test(sing) ? 3 : _TABLE_PERSONNES_RE.test(sing) ? 2 : 1;
    (j.colonnes || []).forEach(c => { r[c] = { niveau, ref: j.cle }; });
  });
  return r;
}
let _gristJointMemo = null;

function buildGristQueryTable() {
  if (!gristRecords || !gristRecords.length) return null;
  const allFields = Object.keys(gristRecords[0]).filter(f => f !== 'id' && f !== 'manualSort');
  if (!allFields.length) return null;

  // Cas fréquent après import Excel dans Grist : colonnes nommées A, B, C...
  // et vrais intitulés présents dans la première ligne. On les reconstruit ici.
  const genericColumns = allFields.every(isGenericGristField);
  if (genericColumns && gristRecords.length > 1) {
    const first = gristRecords[0];
    const headers = allFields.map(f => {
      const v = first[f];
      return (v === undefined || v === null || String(v).trim() === '') ? f : String(v).trim();
    });
    const usable = headers.filter(Boolean);
    const objects = gristRecords.slice(1).map(rec => {
      const obj = {};
      allFields.forEach((f, i) => {
        const h = headers[i];
        if (h) obj[h] = rec[f];
      });
      return obj;
    });
    return avecUnite({ source: 'Grist', name: 'Table Grist connectée', headers: usable, objects });
  }

  // Cas où la table Grist a déjà de vrais noms de colonnes.
  // v27.5.98 — tables liées du document (élèves, offre…) ajoutées par leur colonne commune ; mémorisé tant que rien ne change
  const liees = (typeof gristTablesLiees !== 'undefined' && Array.isArray(gristTablesLiees)) ? gristTablesLiees : [];
  if (liees.length) {
    if (_gristJointMemo && _gristJointMemo.recs === gristRecords && _gristJointMemo.liees === liees) return _gristJointMemo.table;
    // v27.5.31 — références Grist (lues dans le document, sinon déduites des noms), en chaîne ; puis colonnes communes
    const tables = Object.fromEntries(liees.map(t => [t.nom, t.objets || []]));
    const principale = (typeof gristTableCourante !== 'undefined' && gristTableCourante) || '__principale__';
    tables[principale] = gristRecords;
    const refs = {};
    // liens lus dans le document (exacts) ; sinon déduits des noms de colonnes
    Object.keys(tables).forEach(n => { refs[n] = gristReferences ? (gristReferences[n === principale ? (gristTableCourante || n) : n] || {}) : referencesDeduites(tables[n], tables); });
    const parRef = enrichirParReferences(gristRecords, principale, tables, refs);
    const restantes = liees.filter(t => !parRef.jointures.some(j => j.table === t.nom));
    const parCle = joindreTablesLiees(parRef.objets, restantes);
    const objets = parCle.objets, jointures = [...parRef.jointures, ...parCle.jointures];
    if (jointures.length) {
      const headers = Object.keys(objets[0]).filter(f => f !== 'id' && f !== 'manualSort');
      const table = avecUnite({ source: 'Grist', name: `Table Grist connectée (+ ${[...new Set(jointures.map(j => j.table))].join(', ')})`, headers, objects: objets, jointures, routes: routesDesColonnes(headers, jointures, gristRecords) });
      // v27.5.32 — table d'événements (Activites) qui pointe vers la personne suivie (Jeune) : plusieurs lignes par
      // personne ; « combien de jeunes » compte des jeunes différents, « combien d'actions » des lignes
      if (!table.rowUnit) {
        const ref = jointures.find(j => j.reference && !j.liste && !j.indirecte && _TABLE_PERSONNES_RE.test(_motsNom(j.table).join(' ')) && !_TABLE_PERSONNEL_RE.test(_motsNom(j.table).join(' ')));
        if (ref) {
          const vals = objets.map(o => String(o?.[ref.cle] ?? '').trim()).filter(Boolean);
          if (vals.length && new Set(vals).size < vals.length * 0.95) { table.rowUnit = 'voeu'; table.cleEleve = ref.cle; table.uniteLignes = uniteDeTable(principale === '__principale__' ? 'lignes' : principale); }
        }
      }
      _gristJointMemo = { recs: gristRecords, liees, table };
      return table;
    }
  }
  return avecUnite({ source: 'Grist', name: 'Table Grist connectée', headers: allFields, objects: gristRecords });
}

/* ═══════════════════════ SOURCE ACTIVE ═══════════════════════
   Une seule source à la fois, choisie dans le sélecteur au-dessus de la
   zone de question :
   - 'opendata' (par défaut au lancement) : open data Parcoursup n-1
   - 'grist'    : la table Grist liée au widget (sur choix explicite)
   - 'file'     : un fichier Excel / CSV importé (reste dans le navigateur)
   Si la source choisie n'est pas disponible, on se replie sur l'open data. */
let activeSourceKind = 'opendata';
let importedFile = null; // { name, sheets: [noms], sheet, workbook, table }

function getActiveSourceKind() {
  if (activeSourceKind === 'grist' && (typeof gristRecords === 'undefined' || !gristRecords || !gristRecords.length)) return 'opendata';
  if (activeSourceKind === 'file' && !(importedFile && importedFile.table)) return 'opendata';
  return activeSourceKind;
}

function isGristSourceActive() {
  return getActiveSourceKind() === 'grist';
}

function refreshSourceUI() {
  ['updateSourceHub', 'renderContextPills', 'updateChatSub', 'renderSuggestions', 'renderMiniSuggestions'].forEach(fn => {
    try { if (typeof window !== 'undefined' && typeof window[fn] === 'function') window[fn](); } catch (e) { /* UI absente */ }
  });
}

// Change de source. Le contexte d'analyse (filtres, historique) est remis à
// zéro : des filtres posés sur une source n'ont pas de sens sur une autre.
function setActiveSource(kind) {
  const next = ['opendata', 'grist', 'file'].includes(kind) ? kind : 'opendata';
  const changed = next !== getActiveSourceKind();
  activeSourceKind = next;
  if (changed && typeof resetContextSilent === 'function') { try { resetContextSilent(); } catch (e) {} }
  refreshSourceUI();
  return getActiveSourceKind();
}

function clearImportedFile() {
  importedFile = null;
  if (activeSourceKind === 'file') setActiveSource('opendata');
  else refreshSourceUI();
}

function getActiveQueryTables() {
  const kind = getActiveSourceKind();
  if (kind === 'grist') {
    const gristTable = buildGristQueryTable();
    if (gristTable && gristTable.objects && gristTable.objects.length) return [gristTable];
  }
  if (kind === 'file' && importedFile && importedFile.table) return [importedFile.table];

  // Open data Parcoursup (source par défaut)
  if (typeof getDefaultOpenDataTable === 'function') {
    const def = getDefaultOpenDataTable();
    if (def && def.objects && def.objects.length) return [def];
  }
  return [];
}

/* ─────────── Import d'un fichier Excel / CSV ───────────
   Le fichier est lu dans le navigateur (rien n'est envoyé ailleurs) et
   transformé en table : en-têtes + lignes. Gère les exports dont la
   ligne d'en-têtes n'est pas la première (titres, lignes vides au-dessus). */
const IMPORT_EXTENSIONS = /\.(xlsx|xlsm|xls|ods|csv|txt)$/i;
const IMPORT_MAX_BYTES = 50 * 1024 * 1024;

function cellToValue(v) {
  if (Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v)) {
    const p = n => String(n).padStart(2, '0');
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
  }
  if (typeof v === 'string') return v.trim();
  return v === null || v === undefined ? '' : v;
}

// Tableau de lignes (tableaux de cellules) → table { headers, objects }
function rowsToTable(rows) {
  const clean = (rows || []).map(r => (r || []).map(cellToValue));
  const filled = r => r.filter(c => c !== '' && c !== null && c !== undefined).length;
  const nonEmpty = clean.filter(r => filled(r) > 0);
  if (!nonEmpty.length) return null;
  const maxCols = Math.max(...nonEmpty.slice(0, 50).map(filled));
  // Ligne d'en-têtes : la première (parmi les 15 premières) assez remplie,
  // composée surtout de textes
  let h = clean.findIndex((r, i) => i < 15 && filled(r) >= Math.max(2, Math.ceil(maxCols * 0.6))
    && r.filter(c => typeof c === 'string' && c !== '').length >= filled(r) * 0.6);
  if (h < 0) h = clean.findIndex(r => filled(r) > 0);
  const raw = clean[h];
  const width = Math.max(raw.length, ...clean.slice(h + 1, h + 200).map(r => r.length));
  const seen = new Map();
  const headers = [];
  for (let i = 0; i < width; i++) {
    let name = String(raw[i] ?? '').replace(/\s+/g, ' ').trim() || `Colonne ${i + 1}`;
    const n = (seen.get(name) || 0) + 1;
    seen.set(name, n);
    if (n > 1) name = `${name} (${n})`;
    headers.push(name);
  }
  const objects = clean.slice(h + 1).filter(r => filled(r) > 0).map(r => {
    const o = {};
    headers.forEach((hd, i) => { o[hd] = r[i] ?? ''; });
    return o;
  });
  // v27.8 — lignes de total d'un export (« Total », « Sous-total », « Ensemble ») : ce ne sont pas des données
  const estTotal = o => {
    const vals = headers.map(hd => o[hd]).filter(v => v !== '' && v !== null && v !== undefined);
    return vals.length && vals.length <= Math.max(2, Math.ceil(headers.length * 0.3))
      && /^(total|totaux|sous[- ]?total|ensemble|somme)\b/i.test(String(vals[0]).trim());
  };
  for (let i = objects.length - 1; i >= 0; i--) if (estTotal(objects[i])) objects.splice(i, 1);
  // v27.5.84 — ligne de total entièrement remplie (« Total académie », « Ensemble ») en bas d'un tableau déjà calculé :
  // retirée aussi (avant : gardée, donc comptée deux fois dans une somme). Seulement en fin de tableau, et « Ensemble »
  // seul (« Ensemble scolaire Saint-… » est un établissement).
  const libelleTotal = o => { const v = headers.map(hd => o[hd]).find(x => x !== '' && x !== null && x !== undefined); return /^(total|totaux|sous[- ]?total)\b|^ensemble$/i.test(String(v ?? '').trim()); };
  while (objects.length > 2 && libelleTotal(objects[objects.length - 1])) objects.pop();
  // Colonnes entièrement vides et sans en-tête : retirées
  const keep = headers.filter((hd, i) => String(raw[i] ?? '').trim() !== '' || objects.some(o => o[hd] !== ''));
  if (keep.length !== headers.length) objects.forEach(o => headers.forEach(hd => { if (!keep.includes(hd)) delete o[hd]; }));
  return { headers: keep, objects };
}

// v27.5.84 — octets 0x80–0x9F de Windows-1252 (œ, ’, €, …) : certains moteurs (Node 20) les décodent comme du Latin-1
// (caractères de contrôle) ; « vœux » devenait illisible et la colonne des vœux n'était plus reconnue. Remis ici.
const CP1252_C1 = { 0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡', 0x88: 'ˆ', 0x89: '‰', 0x8a: 'Š', 0x8b: '‹', 0x8c: 'Œ', 0x8e: 'Ž',
  0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—', 0x98: '˜', 0x99: '™', 0x9a: 'š', 0x9b: '›', 0x9c: 'œ', 0x9e: 'ž', 0x9f: 'Ÿ' };
function decodeText(buffer) {
  const utf8 = new TextDecoder('utf-8').decode(buffer);
  if (!utf8.includes('�')) return utf8.replace(/^﻿/, '');
  try { return new TextDecoder('windows-1252').decode(buffer).replace(/[\u0080-\u009f]/g, c => CP1252_C1[c.charCodeAt(0)] || c); } catch (e) { return utf8; }
}

function parseDelimitedText(text) {
  const first = (text.split(/\r?\n/).find(l => l.trim()) || '');
  const count = ch => first.split(ch).length - 1;
  const sep = [';', '\t', ','].sort((a, b) => count(b) - count(a))[0];
  const rows = [];
  let row = [], cur = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
      else cur += c;
    } else if (c === '"') inQ = true;
    else if (c === sep) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); rows.push(row); row = []; cur = '';
    } else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  // Nombres « à la française » (1 234,5) → nombres
  return rows.map(r => r.map(v => {
    const t = String(v).trim();
    if (/^0\d/.test(t)) return t; // codes (postal, département…) : zéro initial conservé
    if (/^-?\d{1,3}([ \u00a0\u202f]?\d{3})*([.,]\d+)?$|^-?\d+([.,]\d+)?$/.test(t)) {
      const x = Number(t.replace(/[ \u00a0\u202f]/g, '').replace(',', '.'));
      if (isFinite(x)) return x;
    }
    return t;
  }));
}

function buildImportedTable(fileName, sheetName, rows) {
  const t = rowsToTable(rows);
  if (!t || !t.objects.length) return null;
  return avecUnite({
    source: 'Fichier',
    name: sheetName ? `${fileName} — ${sheetName}` : fileName,
    fileName, sheetName: sheetName || '',
    headers: t.headers, objects: t.objects
  });
}

function sheetRows(workbook, sheetName) {
  const ws = workbook.Sheets[sheetName];
  if (!ws) return [];
  return XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true, blankrows: false });
}

async function importSpreadsheetFile(file) {
  if (!file) throw new Error('Aucun fichier.');
  if (!IMPORT_EXTENSIONS.test(file.name || '')) throw new Error('Format non pris en charge : importez un fichier Excel (.xlsx, .xls) ou CSV.');
  if (file.size > IMPORT_MAX_BYTES) throw new Error('Fichier trop volumineux (plus de 50 Mo) : importez-le plutôt dans Grist (Ajouter → Importer depuis un fichier).');
  const buffer = await file.arrayBuffer();
  let info;
  if (/\.(csv|txt)$/i.test(file.name)) {
    const table = buildImportedTable(file.name, '', parseDelimitedText(decodeText(buffer)));
    info = { name: file.name, sheets: [], sheet: '', workbook: null, table };
  } else {
    if (typeof XLSX === 'undefined') throw new Error('La bibliothèque de lecture Excel n\'est pas chargée. Rechargez le widget.');
    const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
    const sheets = workbook.SheetNames || [];
    // Premier onglet qui contient un vrai tableau (au moins 2 colonnes et 2 lignes) ; un onglet « Notice »
    // fait d'une seule colonne de texte est sauté. À défaut, premier onglet non vide.
    let sheet = sheets[0], table = null, repli = null;
    for (const sh of sheets) {
      const t = buildImportedTable(file.name, sheets.length > 1 ? sh : '', sheetRows(workbook, sh));
      if (!t) continue;
      if (!repli) repli = { sh, t };
      if (t.headers.length >= 2 && t.objects.length >= 2) { sheet = sh; table = t; break; }
    }
    if (!table && repli) { sheet = repli.sh; table = repli.t; }
    info = { name: file.name, sheets, sheet, workbook, table };
  }
  if (!info.table) throw new Error('Aucune donnée tabulaire trouvée dans ce fichier.');
  importedFile = info;
  setActiveSource('file');
  return info.table;
}

function selectImportedSheet(sheetName) {
  if (!importedFile || !importedFile.workbook) return null;
  const table = buildImportedTable(importedFile.name, sheetName, sheetRows(importedFile.workbook, sheetName));
  if (!table) throw new Error(`L'onglet « ${sheetName} » ne contient pas de données.`);
  importedFile.sheet = sheetName;
  importedFile.table = table;
  if (typeof resetContextSilent === 'function') { try { resetContextSilent(); } catch (e) {} }
  activeSourceKind = 'file';
  refreshSourceUI();
  return table;
}


function getActiveDataSource() {
  const tables = getActiveQueryTables();
  if (!tables || !tables.length) return null;
  const t = tables[0];
  return {
    source: t.source || 'Données',
    name: t.name || t.docName || 'Table active',
    headers: t.headers || [],
    rows: t.objects || []
  };
}

/* ═══════════════════════ SYNTHÈSE DE TABLE COMPLÈTE ═══════════════════════
   Pour les questions générales du type "résume ce document", on ne doit pas
   envoyer seulement les 50 premières lignes Grist. On calcule ici un profil
   statistique sur TOUTES les lignes disponibles, à la manière d'une synthèse
   automatique de fichier tabulaire. */
function isEmptyCell(v) {
  return v === undefined || v === null || String(v).trim() === '';
}

function pctFr(n, d, digits = 1) {
  if (!d) return '0,0 %';
  return (n / d * 100).toFixed(digits).replace('.', ',') + ' %';
}

function topCountsForRows(rows, col, max = 12) {
  const counts = new Map();
  let filled = 0;
  rows.forEach(row => {
    const v = row[col];
    if (isEmptyCell(v)) return;
    filled++;
    const key = String(v).trim();
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  const top = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr'))
    .slice(0, max)
    .map(([value, count]) => ({ value, count, pct: filled ? count / filled * 100 : 0 }));
  return { filled, distinct: counts.size, top };
}

function numericStatsForRows(rows, col) {
  // toStrictNumber : convertit une valeur en nombre, retourne NaN si impossible
  const toStrictNumber = (v) => {
    if (v === null || v === undefined || v === '') return NaN;
    const n = typeof v === 'number' ? v : Number(String(v).replace(/\s/g, '').replace(',', '.'));
    return isFinite(n) ? n : NaN;
  };
  const vals = [];
  rows.forEach(row => {
    if (isEmptyCell(row[col])) return;
    const n = toStrictNumber(row[col]);
    if (!isNaN(n)) vals.push(n);
  });
  if (!vals.length) return null;
  vals.sort((a,b) => a-b);
  const sum = vals.reduce((a,b) => a+b, 0);
  const mid = Math.floor(vals.length/2);
  const median = vals.length % 2 ? vals[mid] : (vals[mid-1] + vals[mid]) / 2;
  return { count: vals.length, min: vals[0], max: vals[vals.length-1], avg: sum / vals.length, median, sum };
}

function scoreColumnForSummary(col) {
  const n = normalizeText(col);
  return (
    (/zone.*pays.*basque|pays basque/.test(n) ? 20 : 0) +
    (/grands? groupes?.*formation.*accueil.*acceptee|formation.*accueil.*acceptee/.test(n) ? 18 : 0) +
    (/academie.*accueil|etablissement.*accueil/.test(n) ? 16 : 0) +
    (/specialite|mention/.test(n) ? 14 : 0) +
    (/departement|region/.test(n) ? 10 : 0) +
    (/boursier|serie|type de classe|sexe|neo|apprenti|phase/.test(n) ? 8 : 0) -
    (/code|uai|numero|identifiant|id|manualsort/.test(n) ? 20 : 0)
  );
}

/* Sens détecté d'une colonne (planner.js : nom → abréviations → contenu),
   transmis à Albert pour qu'il comprenne aussi les tables aux colonnes mal
   nommées. Renvoie null si la colonne n'est pas reconnue. */
const DETECTED_KIND_LABELS = {
  zone_basque: 'Zone Pays Basque', boursier: 'statut boursier', nb_voeux: 'nombre de vœux',
  voeu: 'vœux', bac_series: 'série / type de bac', academie: 'académie', departement: 'département',
  commune: 'commune', formation: 'formation', admission: 'proposition / admission',
  apprentissage: 'apprentissage', sexe: 'sexe', year: 'année / session',
  etablissement_accueil: 'établissement d\'accueil', etablissement_origine_nom: 'établissement d\'origine',
  etablissement: 'établissement'
};
const DETECTED_KIND_SCORES = {
  zone_basque: 20, formation: 14, etablissement_accueil: 14, academie: 12, departement: 10,
  boursier: 8, bac_series: 8, sexe: 8, apprentissage: 8, admission: 8, nb_voeux: 6, voeu: 6,
  commune: 6, etablissement: 5, etablissement_origine_nom: 5, year: 4
};

function detectColumnMeaning(col, rows) {
  if (typeof window === 'undefined' || typeof window.plannerColumnKind !== 'function') return null;
  let kind = 'generic';
  try {
    // Valeurs de la table analysée, pour la détection par le contenu
    const values = rows ? topCountsForRows(rows, col, 250).top.map(x => ({ value: x.value, count: x.count })) : undefined;
    kind = window.plannerColumnKind(col, values) || 'generic';
  } catch (e) { return null; }
  if (!DETECTED_KIND_LABELS[kind]) return null;
  let role = {};
  try { role = (typeof window.plannerColumnRole === 'function' && window.plannerColumnRole(col)) || {}; } catch (e) { role = {}; }
  let label = DETECTED_KIND_LABELS[kind];
  const n = normalizeText(col);
  if (kind === 'formation' && /enseignements? .*specialite|specialites? .*suivi/.test(n)) {
    // Spécialités du lycée, pas une formation du supérieur
    return { kind, role, label: 'enseignements de spécialité suivis au lycée' };
  }
  if (kind === 'formation' && !role.accueil) label = 'formation / spécialité';
  if (['academie', 'departement', 'commune', 'formation'].includes(kind)) {
    if (role.accueil) label += ' d\'accueil (formation acceptée)';
    else if (role.origine) label += ' d\'origine (scolarité)';
  }
  return { kind, role, label };
}

function findColumnByMeaning(meanings, test) {
  for (const [col, m] of meanings) if (m && test(m)) return col;
  return null;
}

function buildFullTableSynthesis(table, question = '') {
  if (!table || !table.objects || !table.objects.length) return '';
  const rows = table.objects;
  const headers = table.headers.filter(h => h && !/^(id|manualSort)$/i.test(String(h)));
  const total = rows.length;
  const q = normalizeText(question);

  let out = `=== SYNTHÈSE AUTOMATIQUE SUR TABLE COMPLÈTE (${table.source || 'Données'}) ===\n`;
  out += `Table analysée : ${table.name || 'table'}\n`;
  out += `Nombre total de lignes analysées : ${total}\n`;
  out += `Nombre de colonnes : ${headers.length}\n`;
  out += `Important : cette synthèse est calculée sur toutes les lignes, pas seulement sur un aperçu.\n`;
  if (table.rowUnit === 'formation') {
    out += `ATTENTION — UNE LIGNE = UNE FORMATION (open data agrégé, session ${table.session || ''}, France entière), PAS un candidat. Les comptages de lignes sont des nombres de formations. Pour des effectifs de candidats (vœux, propositions, admis…), additionne les colonnes chiffrées correspondantes. Précise toujours la session et la source (open data Parcoursup) dans ta réponse, et qu'il ne s'agit pas des données individuelles de l'académie.\n`;
  }
  out += `\n`;

  // Colonnes principales : colonnes métier + colonnes dont le nom est cité dans la question.
  // Le score par nom est complété par le sens détecté : une colonne mal nommée
  // mais reconnue (abréviation ou contenu) n'est plus reléguée en fin de liste.
  // Les colonnes techniques (score négatif) restent écartées.
  const meanings = new Map(headers.map(col => [col, detectColumnMeaning(col, rows)]));
  const summaryScore = col => {
    const byName = scoreColumnForSummary(col);
    if (byName < 0) return byName;
    const m = meanings.get(col);
    return Math.max(byName, m ? (DETECTED_KIND_SCORES[m.kind] || 0) : 0);
  };
  const selectedCols = headers
    .map(col => ({ col, score: summaryScore(col) + (q && q.includes(normalizeText(col)) ? 12 : 0) }))
    .filter(x => x.score > -10)
    .sort((a,b) => b.score - a.score)
    .slice(0, 14)
    .map(x => x.col);

  out += `Colonnes principales repérées : ${selectedCols.join(' | ')}\n\n`;

  // Carte des colonnes : sens détecté automatiquement + définition métier
  const mapLines = headers.map(col => {
    const m = meanings.get(col);
    const alias = (typeof columnAlias === 'function') ? columnAlias(col) : '';
    if (!m && !alias) return null;
    return `- ${col} → ${m ? m.label : 'variable'}${alias}`;
  }).filter(Boolean);
  if (mapLines.length) {
    out += `### Sens des colonnes (détecté automatiquement d'après le nom, les abréviations ou le contenu)\n`;
    out += mapLines.join('\n') + '\n';
    out += `Utilise ce sens pour interpréter les colonnes, même si leur nom est abrégé ou peu explicite. Les colonnes absentes de cette liste n'ont pas été reconnues : ne leur prête pas un sens Parcoursup sans indice dans leurs valeurs.\n\n`;
  }

  out += `### Profils des colonnes utiles\n`;
  selectedCols.forEach(col => {
    const cat = topCountsForRows(rows, col, 10);
    const num = numericStatsForRows(rows, col);
    const filledPct = pctFr(cat.filled, total);
    if (cat.filled === 0) {
      out += `- ${col} : aucune valeur renseignée.\n`;
      return;
    }
    const numericRatio = num ? num.count / cat.filled : 0;
    if (num && numericRatio > 0.9 && cat.distinct > 20) {
      out += `- ${col} : ${cat.filled}/${total} valeurs renseignées (${filledPct}). Numérique : moyenne ${num.avg.toFixed(2).replace('.', ',')}, médiane ${num.median}, min ${num.min}, max ${num.max}.\n`;
    } else {
      const topTxt = cat.top.map(x => `${x.value}: ${x.count} (${x.pct.toFixed(1).replace('.', ',')} %)`).join(', ');
      out += `- ${col} : ${cat.filled}/${total} valeurs renseignées (${filledPct}), ${cat.distinct} valeurs distinctes. Principales valeurs : ${topTxt}.\n`;
    }
  });

  // Croisements Parcoursup très utiles pour les synthèses générales.
  // Repli sur le sens détecté si aucun intitulé ne correspond
  const zoneCol = findBestColumn(headers, [/zone.*pays.*basque|pays.*basque|zone/], [])
    || findColumnByMeaning(meanings, m => m.kind === 'zone_basque');
  const groupCol = findBestColumn(headers, [/grands? groupes?.*formation.*accueil.*acceptee|grands? groupes?.*formation|formation.*accueil.*acceptee/], [])
    || findColumnByMeaning(meanings, m => m.kind === 'formation' && m.role.accueil);
  const acadCol = findBestColumn(headers, [/academie/], [/scolarite|origine|lycee/])
    || findColumnByMeaning(meanings, m => m.kind === 'academie' && !m.role.origine);

  if (zoneCol) {
    const z = topCountsForRows(rows, zoneCol, 8);
    const yesVal = z.top.find(x => /^(oui|yes|1|vrai|true)$/i.test(String(x.value).trim()))?.value;
    if (yesVal) {
      const zoneRows = rows.filter(r => normalizeText(r[zoneCol]) === normalizeText(yesVal));
      out += `\n### Focus automatique : ${zoneCol} = "${yesVal}"\n`;
      out += `Lignes concernées : ${zoneRows.length}/${total} (${pctFr(zoneRows.length, total)}).\n`;
      if (groupCol) {
        const c = topCountsForRows(zoneRows, groupCol, 12);
        out += `Répartition par ${groupCol} (${c.filled} valeurs renseignées) : ${c.top.map(x => `${x.value}: ${x.count} (${x.pct.toFixed(1).replace('.', ',')} %)`).join(', ')}.\n`;
      }
      if (acadCol) {
        const c = topCountsForRows(zoneRows, acadCol, 12);
        out += `Répartition par ${acadCol} (${c.filled} valeurs renseignées) : ${c.top.map(x => `${x.value}: ${x.count} (${x.pct.toFixed(1).replace('.', ',')} %)`).join(', ')}.\n`;
      }
    }
  }

  out += `\nConsigne : pour une question de synthèse générale, résume les structures, volumes, colonnes clés et répartitions ci-dessus. Pour une question chiffrée précise, privilégie le résultat calculé localement s'il existe.\n`;
  return out;
}

function getColumnValues(table, col) {
  // v27.5.29 — liste de choix de Grist (tableau) : chaque valeur (avant : « SVT,SES » comme une seule valeur)
  return table.objects
    .flatMap(r => Array.isArray(r[col]) ? r[col] : [r[col]])
    .filter(v => v !== undefined && v !== null && String(v).trim() !== '');
}

function uniqueValues(table, col, max = 300) {
  const m = new Map();
  getColumnValues(table, col).forEach(v => {
    const k = String(v).trim();
    m.set(k, (m.get(k) || 0) + 1);
  });
  return [...m.entries()].sort((a,b) => b[1] - a[1]).slice(0, max).map(([value, count]) => ({ value, count }));
}

function addFilter(filters, col, value, reason, op = 'eq') {
  if (!col || value === undefined || value === null || String(value).trim() === '') return;
  if (filters.some(f => f.col === col && f.op === op)) return;
  filters.push({ col, value: String(value).trim(), reason, op });
}

// v27.7 — filtre « intitulé de formation contenant » : tous les mots présents dans les colonnes de formation de la ligne
const _rowTermsCache = new WeakMap();
function rowContainsAllTerms(row, filter) {
  if (!row || typeof row !== 'object') return false;
  const key = (filter.cols || []).join('\u0001');
  let byCols = _rowTermsCache.get(row);
  if (!byCols) { byCols = new Map(); _rowTermsCache.set(row, byCols); }
  let words = byCols.get(key);
  if (!words) {
    words = new Set(normalizeText((filter.cols || []).map(c => row[c] ?? '').join(' ')).split(' '));
    byCols.set(key, words);
  }
  // chaque terme : une forme ou plusieurs (singulier / pluriel)
  return (filter.terms || []).every(t => (Array.isArray(t) ? t : [t]).some(w => words.has(w)));
}

// v27.14 — conditions chiffrées (« plus de 100 places », « taux d'accès inférieur à 20 ») ; une case vide ne satisfait aucune condition
const OPS_CHIFFRES = { gt: (a, b) => a > b, gte: (a, b) => a >= b, lt: (a, b) => a < b, lte: (a, b) => a <= b, eqn: (a, b) => a === b };
function _chiffreCellule(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = String(v ?? '').replace(/[\s\u00a0\u202f]/g, '').replace(',', '.').replace(/%$/, '');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
function rowMatchesFilter(row, filter) {
  if (filter && filter.op === 'contains_all') return rowContainsAllTerms(row, filter);
  // v27.23 — une valeur parmi une liste (établissements dont le nom correspond : « Lycée Montaigne », …)
  if (filter && filter.op === 'in') return (filter.values || []).includes(normalizeText(row[filter.col]));
  // v27.5.59 — « à Bordeaux ou à Pau », « BTS et BUT » : la ligne remplit l'un des groupes de critères
  if (filter && filter.op === 'or') return (filter.groupes || []).some(g => g.every(f => rowMatchesFilter(row, f)));
  // v27.5.53 — mots présents dans une seule colonne (« Enseignement(s) de spécialité suivi(s) » contient « Sciences
  // Economiques et Sociales » parmi « SES | Mathématiques ») : chaque terme, sous l'une de ses formes
  if (filter && filter.op === 'contains_words' && Array.isArray(filter.sujets) && filter.sujets.length) {
    // v27.5.55 — spécialités du lycée nommées : une des valeurs de la case (« A | B ») est l'une d'elles
    const parts = (filter.cols || [filter.col]).flatMap(c => String(row[c] ?? '').split('|')).map(x => normalizeText(x.replace(/^\s*Msgn\/\s*/i, '')));
    return parts.some(x => filter.sujets.includes(x));
  }
  if (filter && filter.op === 'contains_words') {
    const mots = new Set(normalizeText((filter.cols || [filter.col]).map(c => row[c] ?? '').join(' ')).split(' '));
    return (filter.terms || []).every(t => [].concat(t).some(w => mots.has(w)));
  }
  if (filter && OPS_CHIFFRES[filter.op]) { const x = _chiffreCellule(row[filter.col]); return x !== null && OPS_CHIFFRES[filter.op](x, Number(filter.value)); }
  // v27.5.29 — liste de choix de Grist : « = SVT » si la liste contient SVT ; « ≠ SVT » si elle ne le contient pas
  if (filter && Array.isArray(row[filter.col])) {
    const elems = row[filter.col].map(normalizeText).filter(Boolean), fv = normalizeText(filter.value);
    if (filter.op === 'in') return elems.some(e => (filter.values || []).includes(e));
    if (filter.op === 'neq') return elems.length > 0 && !elems.includes(fv);
    return fv === '' ? !elems.length : elems.includes(fv);
  }
  const rowValue = normalizeText(row[filter.col]);
  const filterValue = normalizeText(filter.value);
  if (filter.op === 'neq') return rowValue !== '' && rowValue !== filterValue;
  return rowValue === filterValue;
}

function detectFilters(table, questionNorm, targetCol) {
  const filters = [];
  const headers = table.headers.filter(Boolean);

  // Cas métier Parcoursup : "basque" signifie Zone du Pays Basque = oui.
  if (/basque|pays basque/.test(questionNorm)) {
    const zoneCol = findBestColumn(headers, [/zone.*pays.*basque|pays.*basque|zone/], []);
    if (zoneCol) {
      const yes = uniqueValues(table, zoneCol).find(x => /^(oui|yes|1|vrai|true)$/.test(normalizeText(x.value))) || uniqueValues(table, zoneCol)[0];
      if (yes) addFilter(filters, zoneCol, yes.value, 'déduit de "basque"');
    }
  }

  // Cas métier : groupe L1 - CUPGE - DEUST - DU.
  if (/\bl1\b/.test(questionNorm) && /cupge/.test(questionNorm) && /deust/.test(questionNorm)) {
    const groupCol = findBestColumn(headers, [/grands? groupes?.*formation.*accueil.*acceptee|groupes?.*formation|formation.*accueil.*acceptee/], []);
    if (groupCol) {
      const match = uniqueValues(table, groupCol).find(x => {
        const n = normalizeText(x.value);
        return /\bl1\b/.test(n) && /cupge/.test(n) && /deust/.test(n) && /\bdu\b/.test(n);
      });
      if (match) addFilter(filters, groupCol, match.value, 'déduit de "L1 - CUPGE - DEUST - DU"');
    }
  }

  // Cas générique utile : "autre académie que Bordeaux", "hors Bordeaux",
  // "académie différente de Bordeaux" => Académie d'accueil != Bordeaux.
  if (/(autre|hors|sauf|different|differente|≠|!=|pas).*bordeaux|bordeaux.*(exclu|exclue|sauf)/.test(questionNorm)) {
    const acadCol = findBestColumn(headers, [/academie/], [/scolarite|origine|lycee/]);
    if (acadCol && acadCol !== targetCol) {
      const bordeaux = uniqueValues(table, acadCol).find(x => normalizeText(x.value) === 'bordeaux');
      if (bordeaux) addFilter(filters, acadCol, bordeaux.value, 'déduit de "autre/hors Bordeaux"', 'neq');
    }
  }

  // Détection générique : si une valeur catégorielle apparaît dans la question,
  // elle devient un filtre, sauf pour la colonne cible du GROUP BY.
  headers.forEach(col => {
    if (col === targetCol || filters.some(f => f.col === col)) return;
    const values = uniqueValues(table, col, 150);
    if (values.length > 150) return;
    for (const item of values) {
      const valNorm = normalizeText(item.value);
      if (['', 'oui', 'non', 'true', 'false'].includes(valNorm)) continue;
      if (valueLooksMentioned(item.value, questionNorm)) {
        addFilter(filters, col, item.value, 'valeur mentionnée dans la question');
        break;
      }
    }
  });

  return filters;
}

function executeLocalDataQuery(question, filterContextText = question) {
  const questionNorm = normalizeText(question);
  const filterContextNorm = normalizeText(filterContextText);
  const asksDistribution = /repartition|ventilation|par |group(e|er)|academie|departement|region|top|classement|combien|nombre|effectif|pourcentage|proportion/.test(questionNorm);
  if (!asksDistribution) return null;

  const tablesToUse = getActiveQueryTables();
  if (!tablesToUse.length) return null;

  let best = null;
  tablesToUse.forEach(table => {
    if (!table.objects || !table.objects.length) return;
    const targetCol = detectTargetColumn(table.headers, questionNorm);
    if (!targetCol) return;
    const filters = detectFilters(table, filterContextNorm, targetCol);
    const sourceBoost = table.source === 'Grist' ? 1000 : 0;
    const score = sourceBoost + filters.length * 10 + (normalizeText(targetCol).includes('accueil') ? 4 : 0) + table.objects.length / 100000;
    if (!best || score > best.score) best = { table, targetCol, filters, score };
  });
  if (!best) return null;

  const filteredRows = best.table.objects.filter(row =>
    best.filters.every(f => rowMatchesFilter(row, f))
  );
  if (!filteredRows.length) return {
    title: 'Requête locale Excel exécutée — aucun résultat',
    text: `Aucune ligne ne correspond aux filtres détectés.\nFiltres : ${best.filters.map(f => `${f.col} ${f.op === 'neq' ? '≠' : '='} "${f.value}"`).join(' ; ') || '(aucun)'}`,
    html: `<h4>Calcul local Excel</h4><p>Aucune ligne ne correspond aux filtres détectés.</p>`
  };

  const counts = new Map();
  let filled = 0;
  filteredRows.forEach(row => {
    const raw = row[best.targetCol];
    if (raw === undefined || raw === null || String(raw).trim() === '') return;
    filled++;
    const key = String(raw).trim();
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  const rows = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr'))
    .map(([value, count]) => ({ value, count, pct: filled ? count / filled * 100 : 0 }));

  const lines = rows.map(r => `- ${r.value}: ${r.count} (${r.pct.toFixed(1).replace('.', ',')} %)`);
  const filterLines = best.filters.map(f => `- ${f.col} ${f.op === 'neq' ? '≠' : '='} "${f.value}"`).join('\n') || '- Aucun filtre détecté';
  const sourceLabel = best.table.source || 'Données';
  const docLabel = best.table.docName ? `\nDocument : ${best.table.docName}` : '';
  const text = `=== RÉSULTAT CALCULÉ LOCALEMENT SUR LES LIGNES ${sourceLabel.toUpperCase()} ===\nSource : ${sourceLabel}${docLabel}\nTable/feuille : ${best.table.name}\nFiltres appliqués :\n${filterLines}\nColonne de répartition : ${best.targetCol}\nLignes retenues : ${filteredRows.length}\nValeurs renseignées dans la colonne de répartition : ${filled}\n\nRépartition :\n${lines.join('\n')}`;
  return { title: `Requête locale ${sourceLabel} exécutée`, text, rows, total: filteredRows.length, filled, filters: best.filters, targetCol: best.targetCol, question };
}


/* ═══════════════════════ ACTIONS LOCALES GÉNÉRIQUES ═══════════════════════
   Albert comprend et rédige ; le widget exécute les opérations mécaniques.
   Cette couche reste volontairement générique : elle ne connaît pas Parcoursup,
   sauf via les détecteurs de filtres déjà existants quand ils sont disponibles. */
function sanitizeFilenamePart(s) {
  return normalizeText(s || '')
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_\-]+/g, '')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'export';
}

function guessExportFilename(question, ext) {
  const q = normalizeText(question || '');
  let name = 'export_donnees';
  if (/pays basque|basque/.test(q)) name = 'candidats_zone_pays_basque';
  else if (/boursier/.test(q)) name = 'candidats_boursiers';
  else if (/admis|accept|favorable/.test(q)) name = 'candidats_admis';
  else if (/apprenti|apprentissage/.test(q)) name = 'candidats_apprentis';
  return `${sanitizeFilenamePart(name)}.${ext}`;
}


function applyLocalActionFilters(rows, filters) {
  if (!filters || !filters.length) return rows.slice();
  return rows.filter(row => filters.every(f => rowMatchesFilter(row, f)));
}

function cleanRowsForExport(rows, headers) {
  return rows.map(row => {
    const out = {};
    headers.forEach(h => {
      if (/^(id|manualSort)$/i.test(String(h))) return;
      out[h] = row[h] ?? '';
    });
    return out;
  });
}

function executeLocalAction(action) {
  if (!action || !action.table) return null;
  const table = action.table;
  const headers = (table.headers || Object.keys(table.objects?.[0] || {})).filter(h => !/^(id|manualSort)$/i.test(String(h)));
  const filteredRows = applyLocalActionFilters(table.objects || [], action.filters || []);
  const exportRows = cleanRowsForExport(filteredRows, headers);

  if (!exportRows.length) {
    return {
      ok: false,
      html: `<h4>Export impossible</h4><p>Aucune ligne ne correspond aux filtres détectés.</p><p style="font-size:11px;color:var(--gris3)">${escapeHtml(formatActionFilters(action.filters))}</p>`
    };
  }

  if (action.tool === 'export_csv') {
    const ws = XLSX.utils.json_to_sheet(exportRows, { header: headers });
    const csv = XLSX.utils.sheet_to_csv(ws);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    triggerBlobDownload(blob, action.filename);
  } else {
    const ws = XLSX.utils.json_to_sheet(exportRows, { header: headers });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Export');
    XLSX.writeFile(wb, action.filename);
  }

  return {
    ok: true,
    rows: exportRows.length,
    html: `<h4>Export généré</h4><p>J'ai créé <strong>${escapeHtml(action.filename)}</strong> avec <strong>${exportRows.length.toLocaleString('fr-FR')}</strong> ligne${exportRows.length>1?'s':''}.</p><p style="font-size:11px;color:var(--gris3)">${escapeHtml(formatActionFilters(action.filters))}</p>`
  };
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatActionFilters(filters) {
  if (!filters || !filters.length) return 'Filtres appliqués : aucun — export de toute la table active.';
  return 'Filtres appliqués : ' + filters.map(f => f.op === 'or' ? `${f.label || 'l\'un ou l\'autre'}` : f.op === 'in' ? `${f.col} : ${f.label || f.value}` : f.op === 'contains_words' ? `${f.col} contient « ${f.label || f.value} »` : `${f.col} ${({ neq: '≠', gt: '>', gte: '≥', lt: '<', lte: '≤' })[f.op] || '='} "${f.value}"`).join(' ; ');
}


