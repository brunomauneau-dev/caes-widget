/* albert.js — Configuration Albert, Grist, envoi de messages, viewer
   Dépend de : config.js, knowledge.js, documents.js, infographic.js, sessions.js */

/* ═══════════════════════ CONFIG ALBERT ═══════════════════════ */
function openConfig() {
  document.getElementById('cfg-key').value = albertConfig.key;
  document.getElementById('cfg-endpoint').value = albertConfig.endpoint;
  document.getElementById('cfg-model').value = albertConfig.model;
  document.getElementById('btn-clear-config').style.display = albertConfig.key ? 'block' : 'none';
  document.getElementById('modal-config').classList.add('show');
}
function closeConfig() {
  document.getElementById('modal-config').classList.remove('show');
}
async function clearConfig() {
  if (!confirm('Effacer la clé API sauvegardée ?')) return;
  albertConfig = { key: '', endpoint: ALBERT_DEFAULT_ENDPOINT, model: 'openweight-large' };
  try {
    await Storage.delete('albert-config');
  } catch(e) {}
  updateConfigStatusBadge();
  closeConfig();
}
async function saveConfig() {
  albertConfig.key = document.getElementById('cfg-key').value.trim();
  albertConfig.endpoint = document.getElementById('cfg-endpoint').value.trim();
  albertConfig.model = document.getElementById('cfg-model').value.trim() || 'openweight-large';

  const saveBtn = document.querySelector('.btn-confirm');
  const originalText = saveBtn.textContent;
  saveBtn.textContent = 'Enregistrement…';
  saveBtn.disabled = true;

  try {
    await Storage.set('albert-config', JSON.stringify(albertConfig));
    updateConfigStatusBadge();
    closeConfig();
  } catch(e) {
    alert('Erreur lors de la sauvegarde : ' + e.message + '\n\nLa configuration reste active pour cette session mais ne sera pas mémorisée.');
    closeConfig();
  } finally {
    saveBtn.textContent = originalText;
    saveBtn.disabled = false;
  }
}

/* ═══════════════════════ GRIST ═══════════════════════ */
grist.ready({ requiredAccess: 'read table' });

/* Charger la config Albert sauvegardée (stockage personnel, non partagé) */
async function loadAlbertConfig() {
  try {
    const saved = await Storage.get('albert-config');
    if (saved && saved.value) {
      const parsed = JSON.parse(saved.value);
      // Ancien proxy (Clever Cloud, arrêté) mémorisé → nouvelle adresse
      const obsolete = !parsed.endpoint || ALBERT_OBSOLETE_ENDPOINTS.some(re => re.test(parsed.endpoint));
      if (obsolete) parsed.endpoint = ALBERT_DEFAULT_ENDPOINT;
      albertConfig = { ...albertConfig, ...parsed };
      if (obsolete) { try { await Storage.set('albert-config', JSON.stringify(albertConfig)); } catch (e) {} }
      updateConfigStatusBadge();
    }
  } catch(e) {
    // Pas encore de config sauvegardée — comportement normal au premier lancement
    console.log('Aucune config Albert sauvegardée encore.');
  }
}
loadAlbertConfig();
if (typeof initSessions === 'function') initSessions();

function updateConfigStatusBadge() {
  const badge = document.querySelector('.albert-badge');
  if (albertConfig.key) {
    badge.innerHTML = '<div class="dot" style="background:var(--vert)"></div>Albert API · connecté';
  } else {
    badge.innerHTML = '<div class="dot"></div>Albert API · non configuré';
  }
}

function quickAsk(text) {
  const input = document.getElementById('chat-input');
  input.value = text;
  sendMessage();
}



function getBriefCascadeColumnOptions() {
  const src = (typeof getActiveDataSource === 'function') ? getActiveDataSource() : null;
  if (!src || !Array.isArray(src.headers)) return [];
  return src.headers
    .filter(h => h && !/^(id|manualSort)$/i.test(String(h)))
    .map(h => String(h).trim())
    .filter(Boolean);
}

function makeCascadeSelectOptions(cols, current = '') {
  const opts = `<option value="">— choisir une colonne —</option>` + cols.map(c => `<option value="${escapeAttr(c)}">${escapeHtml(c)}</option>`).join('');
  return opts.replace(`value="${escapeAttr(current)}"`, `value="${escapeAttr(current)}" selected`);
}

function renumberBriefCascadeLevels() {
  const wrap = document.getElementById('brief-cascade-levels');
  if (!wrap) return;
  [...wrap.querySelectorAll('.cascade-level-row')].forEach((row, i) => {
    const lab = row.querySelector('.cascade-level-index');
    if (lab) lab.textContent = `Niveau ${i + 1}`;
    const up = row.querySelector('[data-action="up"]');
    const down = row.querySelector('[data-action="down"]');
    if (up) up.disabled = i === 0;
    if (down) down.disabled = i === wrap.children.length - 1;
  });
}

function createBriefCascadeLevel(value = '') {
  const cols = getBriefCascadeColumnOptions();
  const row = document.createElement('div');
  row.className = 'cascade-level-row';
  row.innerHTML = `
    <label class="cascade-level-index">Niveau</label>
    <select class="brief-cascade-level-select">${makeCascadeSelectOptions(cols, value)}</select>
    <div style="display:flex;gap:4px">
      <button type="button" class="cascade-mini-btn" data-action="up" title="Monter">↑</button>
      <button type="button" class="cascade-mini-btn" data-action="down" title="Descendre">↓</button>
    </div>
    <button type="button" class="cascade-mini-btn danger" data-action="remove">Retirer</button>`;
  row.querySelector('[data-action="remove"]').onclick = () => { row.remove(); renumberBriefCascadeLevels(); };
  row.querySelector('[data-action="up"]').onclick = () => {
    const prev = row.previousElementSibling;
    if (prev) row.parentNode.insertBefore(row, prev);
    renumberBriefCascadeLevels();
  };
  row.querySelector('[data-action="down"]').onclick = () => {
    const next = row.nextElementSibling;
    if (next) row.parentNode.insertBefore(next, row);
    renumberBriefCascadeLevels();
  };
  return row;
}

function addBriefCascadeLevel(value = '') {
  const wrap = document.getElementById('brief-cascade-levels');
  if (!wrap) return;
  wrap.appendChild(createBriefCascadeLevel(value));
  renumberBriefCascadeLevels();
}

function getBriefCascadeLevels() {
  const wrap = document.getElementById('brief-cascade-levels');
  if (!wrap) return [];
  const seen = new Set();
  return [...wrap.querySelectorAll('.brief-cascade-level-select')]
    .map(sel => sel.value || '')
    .filter(Boolean)
    .filter(v => {
      if (seen.has(v)) return false;
      seen.add(v);
      return true;
    });
}

function setBriefCascadeLevels(levels) {
  const wrap = document.getElementById('brief-cascade-levels');
  if (!wrap) return;
  wrap.innerHTML = '';
  (levels && levels.length ? levels : ['']).forEach(v => addBriefCascadeLevel(v));
  renumberBriefCascadeLevels();
}

function suggestBriefCascadeLevels() {
  const cols = getBriefCascadeColumnOptions();
  const pick = (patterns, excludes = []) => findBestColumn(cols, patterns, excludes);
  const suggestions = [
    pick([/acad[eé]mie.*accueil|acad[eé]mie.*[eé]tablissement.*accept/i]),
    pick([/[eé]tablissement.*accueil.*accept|[eé]tablissement.*accept/i]),
    pick([/grands? groupes?.*formation.*accept|groupe.*formation/i]),
    pick([/sp[eé]cialit[eé].*mention.*formation.*accept|mention.*formation.*accept|formation.*accueil.*accept/i]),
    pick([/s[eé]rie.*classe|s[eé]rie/i]),
    pick([/boursier/i])
  ].filter(Boolean);
  const unique = [];
  suggestions.forEach(x => { if (!unique.includes(x)) unique.push(x); });
  return unique.slice(0, 6);
}

function autoFillBriefCascadeLevels() {
  const suggested = suggestBriefCascadeLevels();
  setBriefCascadeLevels(suggested.length ? suggested : ['']);
}

function populateBriefCascadeSelectors() {
  const cols = getBriefCascadeColumnOptions();
  const current = getBriefCascadeLevels();
  const wrap = document.getElementById('brief-cascade-levels');
  if (!wrap) return;
  if (!wrap.children.length) {
    const suggested = suggestBriefCascadeLevels().slice(0, 3);
    setBriefCascadeLevels(suggested.length ? suggested : ['']);
    return;
  }
  [...wrap.querySelectorAll('.brief-cascade-level-select')].forEach(sel => {
    const value = sel.value;
    sel.innerHTML = makeCascadeSelectOptions(cols, value);
    if (cols.includes(value)) sel.value = value;
  });
  renumberBriefCascadeLevels();
}

function filterRowsFromBriefScope(rows, scope) {
  if (!rows || !rows.length) return [];
  const src = (typeof getActiveDataSource === 'function') ? getActiveDataSource() : null;
  const headers = src ? src.headers : Object.keys(rows[0] || {});
  const findCol = (patterns, excludes=[]) => findBestColumn(headers, patterns, excludes);
  const eqNorm = (v, target) => normalizeText(v) === normalizeText(target);
  if (scope === 'Zone du Pays Basque = oui') {
    const col = findCol([/zone.*pays.*basque|pays.*basque/i]);
    return col ? rows.filter(r => /^(oui|yes|true|1)$/i.test(String(r[col] ?? '').trim())) : rows;
  }
  if (scope === 'boursiers' || scope === 'non-boursiers') {
    const col = findCol([/boursier/i], [/lyc[eé]e/i]);
    if (!col) return rows;
    return rows.filter(r => {
      const yes = /^(oui|yes|true|1)$/i.test(String(r[col] ?? '').trim());
      return scope === 'boursiers' ? yes : !yes;
    });
  }
  if (scope === 'apprentis') {
    const col = findCol([/apprenti|apprentissage/i]);
    return col ? rows.filter(r => /^(oui|yes|true|1)$/i.test(String(r[col] ?? '').trim())) : rows;
  }
  if (scope === 'admis') {
    const col = findCol([/r[eé]pondu favorablement|proposition.*accept|accept[eé]e/i]);
    return col ? rows.filter(r => /^(oui|yes|true|1)$/i.test(String(r[col] ?? '').trim())) : rows;
  }
  return rows;
}

function buildCascadeNodes(rows, levels, topN, depth = 0) {
  const col = levels[depth];
  if (!col) return [];
  const counts = new Map();
  rows.forEach(r => {
    const v = r[col];
    if (isEmptyCell(v)) return;
    const key = String(v).trim();
    if (!counts.has(key)) counts.set(key, []);
    counts.get(key).push(r);
  });
  return [...counts.entries()]
    .map(([label, childRows]) => ({
      label,
      count: childRows.length,
      percent: rows.length ? childRows.length / rows.length * 100 : 0,
      children: buildCascadeNodes(childRows, levels, topN, depth + 1)
    }))
    .sort((a,b) => b.count - a.count || a.label.localeCompare(b.label, 'fr'))
    .slice(0, topN);
}

function flattenCascadeForPrompt(nodes, total, depth = 0, maxLines = 80, acc = []) {
  if (acc.length >= maxLines) return acc;
  nodes.forEach(n => {
    if (acc.length >= maxLines) return;
    const indent = '  '.repeat(depth);
    acc.push(`${indent}- ${n.label} : ${n.count} (${pctFr(n.count, total)})`);
    if (n.children && n.children.length) flattenCascadeForPrompt(n.children, n.count, depth + 1, maxLines, acc);
  });
  return acc;
}

function getBriefCascadeAnalysis() {
  const enabled = document.getElementById('brief-cascade-enabled')?.checked;
  if (!enabled) return null;
  const src = (typeof getActiveDataSource === 'function') ? getActiveDataSource() : null;
  if (!src || !src.rows || !src.rows.length) return null;
  const scope = document.getElementById('brief-scope')?.value || 'auto';
  const levels = getBriefCascadeLevels();
  if (!levels.length) return null;
  const topN = Number(document.getElementById('brief-cascade-top')?.value || 8);
  const scopedRows = filterRowsFromBriefScope(src.rows, scope);
  const nodes = buildCascadeNodes(scopedRows, levels, topN);
  const lines = flattenCascadeForPrompt(nodes, scopedRows.length);
  return {
    source: src.source,
    scope,
    levels,
    topN,
    total: scopedRows.length,
    nodes,
    text: `TABLEAU EN CASCADE CALCULÉ LOCALEMENT\nPérimètre appliqué : ${scope}\nLignes retenues : ${scopedRows.length}\nNiveaux : ${levels.join(' → ')}\nTop par niveau : ${topN}\n${lines.join('\n')}`
  };
}


function openInfographicBrief(prefill = '') {
  const modal = document.getElementById('modal-infographic-brief');
  if (!modal) return quickAsk(prefill || 'Fais-moi une infographie adaptive sur ce jeu de données');
  const free = document.getElementById('brief-free');
  if (free && prefill) free.value = prefill;
  populateBriefCascadeSelectors();
  const summary = document.getElementById('brief-source-summary');
  if (summary) {
    const src = getActiveDataSource ? getActiveDataSource() : null;
    summary.textContent = src ? `Source : ${src.source} · ${src.rows.length.toLocaleString('fr-FR')} lignes · ${src.headers.length} colonnes` : 'Source : aucun jeu de données actif détecté.';
  }
  modal.classList.add('show');
}

function closeInfographicBrief() {
  const modal = document.getElementById('modal-infographic-brief');
  if (modal) modal.classList.remove('show');
}

function getActiveBriefBlocks() {
  return [...document.querySelectorAll('#brief-blocks .brief-chip.active')].map(x => x.dataset.block || x.textContent.trim());
}

function buildInfographicBriefPrompt() {
  const scope = document.getElementById('brief-scope')?.value || 'auto';
  const angle = document.getElementById('brief-angle')?.value || 'synthese';
  const compare = document.getElementById('brief-compare')?.value.trim() || '';
  const depth = document.getElementById('brief-depth')?.value || 'standard';
  const include = document.getElementById('brief-include')?.value.trim() || '';
  const exclude = document.getElementById('brief-exclude')?.value.trim() || '';
  const free = document.getElementById('brief-free')?.value.trim() || '';
  const blocks = getActiveBriefBlocks();

  const scopeText = {
    auto: "Déduire le périmètre de la demande libre, sans imposer le Pays Basque par défaut.",
    ensemble: "Périmètre : ensemble des candidats.",
    boursiers: "Périmètre : candidats boursiers uniquement ; comparer aux non-boursiers seulement si demandé.",
    'non-boursiers': "Périmètre : candidats non boursiers uniquement.",
    apprentis: "Périmètre : candidats apprentis uniquement.",
    admis: "Périmètre : candidats ayant répondu favorablement / ayant accepté une proposition.",
    personnalise: "Périmètre personnalisé : il est défini dans la demande libre et les priorités ci-dessous."
  }[scope] || `Périmètre obligatoire : ${scope}.`;

  let prompt = `Fais-moi une infographie Parcoursup en respectant strictement ce brief.\n\n`;
  prompt += `PÉRIMÈTRE\n- ${scopeText}\n`;
  prompt += `- Ne mélange pas ce périmètre avec l'ensemble des candidats, sauf dans une section explicitement comparative.\n`;
  prompt += `- Chaque section doit afficher son périmètre.\n\n`;
  prompt += `ANGLE\n- ${angle}\n`;
  if (compare) prompt += `- Comparaison demandée : ${compare}\n`;
  prompt += `\nBLOCS À UTILISER\n- ${blocks.length ? blocks.join('\n- ') : 'choisir les blocs utiles'}\n`;
  prompt += `\nFORMAT\n- ${depth}\n`;
  if (include) prompt += `\nÀ AFFICHER EN PRIORITÉ\n${include}\n`;
  if (exclude) prompt += `\nÀ ÉVITER / EXCLURE\n${exclude}\n`;
  if (free) prompt += `\nDEMANDE LIBRE\n${free}\n`;
  prompt += `\nRÈGLE DE LISIBILITÉ\n- N'utilise pas de ratios ambigus du type \"1789 / 579 +209 %\" pour une relation partie/tout. Utilise des libellés explicites : Bordeaux 75,5 % / autres académies 24,5 %.\n`;
  prompt += `- Si le brief dit \"Basques seulement\", ne fais pas de section globale sauf comparaison explicitement demandée.\n`;
  return prompt;
}

function submitInfographicBrief() {
  const prompt = buildInfographicBriefPrompt();
  closeInfographicBrief();
  quickAsk(prompt);
}

document.addEventListener('click', function(e) {
  const chip = e.target.closest && e.target.closest('#brief-blocks .brief-chip');
  if (chip) chip.classList.toggle('active');
});

function getUploadedRowsCount() {
  return documents.reduce((sum, d) => {
    if (!d.tables || !d.tables.length) return sum;
    return sum + d.tables.reduce((s, t) => s + (t.objects ? t.objects.length : 0), 0);
  }, 0);
}

function updateSourceHub() {
  const gristCard = document.getElementById('grist-source-card');
  const gristDetail = document.getElementById('grist-source-detail');
  const gristActions = document.getElementById('grist-source-actions');
  const columnsCard = document.getElementById('grist-columns-card');
  const columnsDetail = document.getElementById('grist-columns-detail');
  const filtersCard = document.getElementById('grist-filters-card');
  const filtersDetail = document.getElementById('grist-filters-detail');
  if (!gristCard) return;

  // Carte « Source active » : décrit la source choisie dans le sélecteur
  const activeTable = (typeof getActiveQueryTables === 'function') ? (getActiveQueryTables() || [])[0] : null;
  const kind = (typeof getActiveSourceKind === 'function') ? getActiveSourceKind() : 'opendata';
  const titleEl = gristCard.querySelector('.sc-title');
  if (titleEl) titleEl.textContent = 'Source active';
  const badge = gristCard.querySelector('.sc-badge');
  if (activeTable) {
    const headers = activeTable.headers || [];
    gristCard.className = 'source-card active';
    if (badge) badge.textContent = { grist: 'table Grist', file: 'fichier importé', opendata: 'open data' }[kind] || 'active';
    const unit = activeTable.rowUnit === 'formation' ? ' · 1 ligne = 1 formation' : '';
    const gristNote = (kind !== 'grist' && gristRecords && gristRecords.length)
      ? `<br><span style="color:var(--gris3)">Table Grist liée disponible (${gristRecords.length.toLocaleString('fr-FR')} lignes) : choisissez-la dans le sélecteur sous la conversation.</span>` : '';
    gristDetail.innerHTML = `<strong>${escapeHtml(activeSourceLabel())}</strong><br><strong>${activeTable.objects.length.toLocaleString('fr-FR')}</strong> lignes · <strong>${headers.length}</strong> colonnes${unit}. Changez de source avec le sélecteur sous la conversation.${gristNote}`;
    if (gristActions) gristActions.style.display = 'flex';

    // Colonnes reconnues par le moteur (dimensions analysables)
    if (columnsCard && columnsDetail && typeof window.plannerColumnKind === 'function') {
      const kindLabels = {
        zone_basque: '🗺 Zone Pays Basque', boursier: '💰 Statut boursier',
        academie: '🏫 Académie', formation: '📚 Formation', bac_series: '🎓 Série de bac',
        apprentissage: '🔧 Apprentissage', sexe: '👤 Sexe', admission: '✅ Admission',
        departement: '📍 Département', commune: '📍 Commune', voeu: '📋 Vœux',
        etablissement_accueil: '🏛 Établissement d\'accueil', nb_voeux: '🔢 Nb vœux'
      };
      const recognized = [];
      headers.forEach(col => {
        const k = window.plannerColumnKind(col);
        if (kindLabels[k] && !recognized.find(r => r.kind === k)) recognized.push({ kind: k, label: kindLabels[k], col });
      });
      if (recognized.length) {
        columnsCard.style.display = '';
        columnsDetail.innerHTML = recognized.map(r =>
          `<span style="display:inline-flex;align-items:center;gap:4px;margin:2px 4px 2px 0;font-size:11px">${r.label}</span>`
        ).join('');
      } else {
        columnsCard.style.display = 'none';
      }
    }
  } else {
    gristCard.className = 'source-card';
    if (badge) badge.textContent = 'en attente';
    gristDetail.textContent = (typeof defaultOpenDataState !== 'undefined' && defaultOpenDataState === 'error')
      ? 'Open data Parcoursup indisponible pour le moment. Importez un fichier Excel/CSV ou choisissez la table Grist dans le sélecteur sous la conversation.'
      : 'Chargement de l\'open data Parcoursup…';
    if (gristActions) gristActions.style.display = 'none';
    if (columnsCard) columnsCard.style.display = 'none';
  }

  // Filtres persistants actifs
  if (filtersCard && filtersDetail) {
    if (persistentFilters && persistentFilters.length) {
      filtersCard.style.display = '';
      filtersDetail.innerHTML = persistentFilters.map(f =>
        `<span style="display:block;font-size:11px;margin:2px 0">🔒 ${escapeHtml(f.label || f.value)}</span>`
      ).join('');
    } else {
      filtersCard.style.display = 'none';
    }
  }

  if (typeof updateKnowledgeStatusBadge === 'function') updateKnowledgeStatusBadge();
}

/* v27.5.98 — Tables liées : quand le widget est posé sur une table qui partage une colonne avec d'autres tables du
   document (base d'affectation : Voeux ↔ Eleves, Offre), il les lit aussi (lecture seule) pour répondre aux questions
   sur l'origine des élèves ou la formation demandée. Il faut l'« Accès complet au document » ; sinon, rien ne change. */
let _liaisonEnCours = false, _liaisonTable = null;
async function chargerTablesLieesGrist() {
  if (_liaisonEnCours || !gristRecords || !gristRecords.length) return;
  _liaisonEnCours = true;
  try {
    if (!grist.docApi || typeof grist.docApi.listTables !== 'function' || typeof grist.docApi.fetchTable !== 'function') return;
    const courante = (grist.selectedTable && typeof grist.selectedTable.getTableId === 'function') ? await grist.selectedTable.getTableId() : null;
    if (courante && courante === _liaisonTable) return;
    const ids = await grist.docApi.listTables();
    const champs = new Set(Object.keys(gristRecords[0] || {}).filter(c => c !== 'id' && c !== 'manualSort'));
    // v27.6.31 — liens exacts du document : type « Ref:Table » / « RefList:Table » de chaque colonne (tables internes de
    // Grist). Illisibles (accès limité, version de Grist) : les liens sont déduits des noms de colonnes.
    let refs = null;
    try {
      const tb = await grist.docApi.fetchTable('_grist_Tables'), co = await grist.docApi.fetchTable('_grist_Tables_column');
      const nomTable = new Map((tb.id || []).map((x, i) => [x, tb.tableId[i]])), nomCol = new Map((co.id || []).map((x, i) => [x, co.colId[i]]));
      refs = {};
      (co.id || []).forEach((x, i) => {
        const m = /^(Ref|RefList):(.+)$/.exec(String(co.type[i] || ''));
        const t = nomTable.get(co.parentId[i]);
        if (!m || !t) return;
        (refs[t] = refs[t] || {})[co.colId[i]] = { cible: m[2], liste: m[1] === 'RefList', affiche: co.visibleCol && co.visibleCol[i] ? (nomCol.get(co.visibleCol[i]) || null) : null };
      });
      if (!Object.keys(refs).length) refs = null;
    } catch (e) { refs = null; }
    // tables atteintes par les liens depuis la table du widget (en chaîne)
    const atteintes = new Set();
    if (refs && courante) { const file = [courante]; while (file.length) { const t = file.shift(); Object.values(refs[t] || {}).forEach(r => { if (!atteintes.has(r.cible) && r.cible !== courante) { atteintes.add(r.cible); file.push(r.cible); } }); } }
    const liees = [];
    for (const id of ids || []) {
      if (id === courante || /^_grist/i.test(id)) continue;
      const data = await grist.docApi.fetchTable(id);
      if (atteintes.has(id)) { liees.push({ nom: id, objets: lignesDepuisColonnes(data) }); continue; }
      // aucune colonne commune, ni colonne Référence à son nom (« Etablissement » → « Etablissements ») : sans rapport
      if (!Object.keys(data || {}).some(c => champs.has(c)) && !(typeof colonneVersTable === 'function' && colonneVersTable(champs, id))) continue;
      liees.push({ nom: id, objets: lignesDepuisColonnes(data) });
    }
    gristTablesLiees = liees;
    gristReferences = refs;
    gristTableCourante = courante || '';
    gristLiaisonEtat = 'ok';
    _liaisonTable = courante;
    const info = document.getElementById('grist-info');
    if (info && liees.length) info.insertAdjacentHTML('beforeend', `<div style="font-size:10px;color:var(--gris3);margin-top:4px">+ tables liées : ${liees.map(t => escapeHtml(t.nom)).join(', ')}</div>`);
    updateSourceHub();
    updateChatSub();
  } catch (e) {
    gristLiaisonEtat = 'refusee'; // accès limité à la table sélectionnée
  } finally {
    _liaisonEnCours = false;
  }
}

grist.onRecords(function(records) {
  if (!records || !records.length) return;
  gristRecords = records;
  chargerTablesLieesGrist();
  const fields = Object.keys(records[0]);
  document.getElementById('grist-info').innerHTML = `
    <div style="font-size:11px;color:var(--texte)">
      <strong>${records.length}</strong> lignes · <strong>${fields.length}</strong> colonnes
    </div>
    <div style="font-size:10px;color:var(--gris3);margin-top:4px;line-height:1.5">
      ${fields.slice(0,6).map(f=>f.replace(/_/g,' ')).join(', ')}${fields.length>6?'…':''}
    </div>`;
  document.getElementById('grist-info').className = '';
  updateSourceHub();
  updateChatSub();
  renderContextPills(); // le sélecteur propose maintenant la table Grist
  renderSuggestions(); // PR4.2 : régénère les suggestions dynamiques maintenant que le schéma réel est connu
  renderMiniSuggestions();
});


/* ═══════════════════════ RENDU DOCUMENTS ═══════════════════════ */
let selectedDocIds = new Set();

function renderDocs() {
  const list = document.getElementById('doc-list');
  list.innerHTML = '';
  documents.forEach(doc => {
    const item = document.createElement('div');
    item.className = 'doc-item' + (selectedDocIds.has(doc.id) ? ' selected' : '');
    const sizeKb = doc.content ? Math.round(doc.content.length / 1024) : 0;

    let statusHtml = '';
    if (doc.status === 'loading') {
      const ocrBadge = document.getElementById('ocr-progress-badge');
      statusHtml = `<div class="doc-status loading">⏳ ${ocrBadge ? 'OCR en cours (peut prendre 1-2 min)…' : 'Extraction…'}</div>`;
    }
    if (doc.status === 'ok') {
      const rowInfo = doc.rowCount ? ` · ${doc.rowCount.toLocaleString('fr-FR')} lignes` : '';
      statusHtml = `<div class="doc-status ok">✓ ${sizeKb} Ko extraits${rowInfo}</div>`;
    }
    if (doc.status === 'error') statusHtml = `<div class="doc-status error" title="${(doc.error||'').replace(/"/g,'&quot;')}" style="cursor:help">✕ Erreur — survolez pour le détail</div>`;
    const adviceHtml = (doc.largeDataWarning && !(typeof isGristSourceActive === 'function' && isGristSourceActive()))
      ? `<div class="doc-advice">Fichier volumineux : l'analyse directe reste possible, mais Grist sera plus robuste pour les requêtes répétées et les infographies.</div>`
      : '';

    item.innerHTML = `
      <button class="doc-remove" onclick="removeDoc('${doc.id}', event)">✕</button>
      <div class="doc-name doc-name-clickable" onclick="openViewer('${doc.id}', event)">${doc.name}</div>
      <div class="doc-meta"><span class="doc-badge ${doc.type}">${doc.type}</span>${(typeof isGristSourceActive === 'function' && isGristSourceActive()) ? '<span class="mode-pill">source secondaire</span>' : ''}</div>
      ${statusHtml}
      ${adviceHtml}
    `;
    item.onclick = (e) => {
      if (e.target.classList.contains('doc-remove') || e.target.classList.contains('doc-name-clickable')) return;
      toggleDocSelection(doc.id);
    };
    list.appendChild(item);
  });
  renderContextPills();
  updateSourceHub();
}

function toggleDocSelection(id) {
  if (selectedDocIds.has(id)) selectedDocIds.delete(id);
  else selectedDocIds.add(id);
  renderDocs();
}

function removeDoc(id, e) {
  e.stopPropagation();
  documents = documents.filter(d => d.id !== id);
  selectedDocIds.delete(id);
  renderDocs();
  updateSourceHub();
  updateChatSub();
}

// Libellé court de la source par défaut (open data), ou '' si inactive
function defaultOpenDataLabel() {
  if (typeof defaultOpenDataState === 'undefined') return '';
  if (defaultOpenDataState === 'loading') return 'Chargement de l\'open data Parcoursup…';
  const t = (typeof getDefaultOpenDataTable === 'function') ? getDefaultOpenDataTable() : null;
  if (t) return `Open data Parcoursup ${t.session} · France entière · ${t.objects.length.toLocaleString('fr-FR')} formations`;
  return '';
}

/* ═══════════════════════ SÉLECTEUR DE SOURCE ═══════════════════════
   Toujours visible au-dessus de la zone de question : on voit sur quoi
   on travaille et on change de source en un clic (open data, table Grist,
   fichier Excel/CSV). Voir getActiveSourceKind / setActiveSource (documents.js). */
function _srcKind() { return (typeof getActiveSourceKind === 'function') ? getActiveSourceKind() : 'opendata'; }
function _gristCount() { return (typeof gristRecords !== 'undefined' && gristRecords) ? gristRecords.length : 0; }

// Libellé de la source active (sous-titre, sélecteur, panneau Sources)
function activeSourceLabel() {
  const kind = _srcKind();
  if (kind === 'grist') {
    const name = (typeof gristTableName !== 'undefined' && gristTableName) ? `« ${gristTableName} »` : 'liée';
    const n = _gristCount();
    return `Table Grist ${name} · ${n.toLocaleString('fr-FR')} ligne${n > 1 ? 's' : ''}`;
  }
  if (kind === 'file' && typeof importedFile !== 'undefined' && importedFile && importedFile.table) {
    const n = importedFile.table.objects.length;
    return `${importedFile.table.name} · ${n.toLocaleString('fr-FR')} ligne${n > 1 ? 's' : ''}`;
  }
  if (typeof defaultOpenDataState !== 'undefined' && defaultOpenDataState === 'error') return 'Open data Parcoursup indisponible';
  return defaultOpenDataLabel() || 'Chargement de l\'open data Parcoursup…';
}

function activeSourceIcon() {
  return { grist: '🗂', file: '📎', opendata: '📊' }[_srcKind()] || '📊';
}

function renderContextPills() {
  const wrap = document.getElementById('context-pills');
  if (!wrap) return;
  const kind = _srcKind();
  const hasFile = typeof importedFile !== 'undefined' && importedFile && importedFile.table;
  const gristN = _gristCount();
  const od = defaultOpenDataLabel();
  const opt = (k, icon, label, sub, enabled = true) =>
    `<button type="button" class="src-opt${kind === k ? ' active' : ''}" ${enabled ? `onclick="chooseSource('${k}')"` : 'disabled'}>` +
    `<span class="src-ico">${icon}</span><span class="src-txt"><strong>${escapeHtml(label)}</strong>${sub ? `<small>${escapeHtml(sub)}</small>` : ''}</span>${kind === k ? '<span class="src-check">✓</span>' : ''}</button>`;
  const sheets = (hasFile && importedFile.sheets && importedFile.sheets.length > 1)
    ? `<label class="src-sheet">Onglet : <select onchange="chooseSheet(this.value)">${importedFile.sheets.map(n => `<option${n === importedFile.sheet ? ' selected' : ''}>${escapeHtml(n)}</option>`).join('')}</select></label>`
    : '';
  wrap.innerHTML = `
    <div class="src-selector">
      <button type="button" class="src-current" onclick="toggleSourceMenu(event)" title="Changer de source de données">
        <span>${activeSourceIcon()}</span><span class="src-current-label">${escapeHtml(activeSourceLabel())}</span><span class="src-caret">▾</span>
      </button>
      ${kind === 'file' ? '<button type="button" class="src-clear" onclick="removeImportedFile()" title="Retirer le fichier et revenir à l\'open data">✕</button>' : ''}
      <div class="src-menu" id="src-menu" hidden>
        ${opt('opendata', '📊', 'Open data Parcoursup' + (typeof defaultOpenDataTable !== 'undefined' && defaultOpenDataTable ? ' ' + defaultOpenDataTable.session : ''),
              od ? 'France entière · 1 ligne = 1 formation' : (typeof defaultOpenDataState !== 'undefined' && defaultOpenDataState === 'error' ? 'Indisponible pour le moment' : 'Chargement…'))}
        ${opt('grist', '🗂', 'Table Grist liée au widget', gristN ? `${gristN.toLocaleString('fr-FR')} lignes` : 'Aucune table liée (réglage du widget dans Grist)', gristN > 0)}
        ${hasFile ? opt('file', '📎', importedFile.name, `${importedFile.table.objects.length.toLocaleString('fr-FR')} lignes`) : ''}
        ${sheets}
        <button type="button" class="src-opt src-import" onclick="openFileImport()"><span class="src-ico">⬆️</span><span class="src-txt"><strong>Importer un fichier Excel / CSV…</strong><small>ou glissez-le sur le widget · reste dans votre navigateur</small></span></button>
      </div>
      <input type="file" id="src-file-input" accept=".xlsx,.xlsm,.xls,.ods,.csv,.txt" hidden onchange="handleImportInput(this)">
    </div>`;
}

function toggleSourceMenu(evt) {
  if (evt) evt.stopPropagation();
  const menu = document.getElementById('src-menu');
  if (!menu) return;
  menu.hidden = !menu.hidden;
}
function closeSourceMenu() {
  const menu = document.getElementById('src-menu');
  if (menu) menu.hidden = true;
}
document.addEventListener('click', e => { if (!e.target.closest || !e.target.closest('.src-selector')) closeSourceMenu(); });

// Message court dans la conversation (sans barre d'actions Graphique/Excel/PDF)
function sourceNotice(html, record = true) {
  if (typeof addMessage !== 'function') return null;
  return addMessage('assistant', html, { noActions: true, record });
}

function announceSourceChange() {
  sourceNotice(`<div class="src-notice">${activeSourceIcon()} Source active : <strong>${escapeHtml(activeSourceLabel())}</strong>. Les prochaines réponses portent sur cette source (contexte d'analyse remis à zéro).</div>`);
}

function chooseSource(kind) {
  closeSourceMenu();
  if (kind === _srcKind()) return;
  if (typeof setActiveSource === 'function') setActiveSource(kind);
  announceSourceChange();
}

function chooseSheet(name) {
  try {
    if (typeof selectImportedSheet === 'function') selectImportedSheet(name);
    announceSourceChange();
  } catch (e) {
    sourceNotice(`<div class="src-notice error">${escapeHtml(e.message)}</div>`, false);
  }
}

function openFileImport() {
  closeSourceMenu();
  const input = document.getElementById('src-file-input');
  if (input) input.click();
}

async function importFileFromUser(file) {
  if (!file) return;
  const loading = sourceNotice(`<div class="src-notice">⏳ Lecture de « ${escapeHtml(file.name)} »…</div>`, false);
  try {
    await importSpreadsheetFile(file);
    if (loading) loading.remove();
    announceSourceChange();
  } catch (e) {
    if (loading) loading.remove();
    sourceNotice(`<div class="src-notice error">Import impossible : ${escapeHtml(e.message)}</div>`, false);
  }
}

function handleImportInput(input) {
  const file = input && input.files && input.files[0];
  if (input) input.value = '';
  importFileFromUser(file);
}

function removeImportedFile() {
  if (typeof clearImportedFile === 'function') clearImportedFile();
  announceSourceChange();
}

// Glisser-déposer un fichier n'importe où sur le widget
(function setupFileDrop() {
  let depth = 0;
  const overlay = () => document.getElementById('drop-overlay');
  const hasFiles = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  document.addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); depth++; const o = overlay(); if (o) o.hidden = false; });
  document.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  document.addEventListener('dragleave', e => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) { const o = overlay(); if (o) o.hidden = true; } });
  document.addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0;
    const o = overlay(); if (o) o.hidden = true;
    importFileFromUser(e.dataTransfer.files[0]);
  });
})();

function updateChatSub() {
  const ok = documents.filter(d => d.status === 'ok').length;
  const total = documents.length;
  let txt = '';
  if (typeof activeSourceLabel === 'function' && typeof getActiveSourceKind === 'function') txt = activeSourceLabel();
  else if (gristRecords.length) txt = `${gristRecords.length.toLocaleString('fr-FR')} lignes Grist`;
  else if (total === 0) txt = (typeof defaultOpenDataLabel === 'function' && defaultOpenDataLabel()) || 'Aucun document chargé';
  else if (ok < total) txt = `${ok}/${total} documents prêts`;
  else txt = `${ok} document${ok>1?'s':''} prêt${ok>1?'s':''}`;
  const chatSub = document.getElementById('chat-sub');
  if (chatSub) chatSub.textContent = txt;
}

/* ═══════════════════════ SUGGESTIONS ═══════════════════════
   PR4.2 — Les suggestions ne sont plus une liste statique : elles sont
   générées à partir des colonnes réellement présentes dans la table Grist
   connectée, via plannerColumnKind() (planner.js). Si les données changent
   (autre table, autres colonnes), les suggestions s'adaptent automatiquement
   au lieu de proposer des questions mortes ou hors-sujet.
   Fallback sur SUGGESTIONS (config.js) si aucune table Grist n'est active. */

// Un gabarit de question par type de colonne reconnu par le planner.
// Une seule question par kind : on privilégie la diversité (couvrir les
// dimensions disponibles) plutôt que la profondeur sur un seul axe.
const SUGGESTION_TEMPLATES = {
  zone_basque:  (col) => `Répartition par académie des candidats du Pays Basque`,
  boursier:     (col) => `Compare les boursiers et les non-boursiers`,
  bac_series:   (col) => `Répartition par ${col}`,
  academie:     (col) => `Répartition par ${col}`,
  departement:  (col) => `Répartition par ${col}`,
  commune:      (col) => `Répartition par ${col}`,
  formation:    (col) => `Répartition par ${col}`,
  admission:    (col) => `Combien de candidats ont répondu favorablement ?`,
  apprentissage:(col) => `Compare les candidats en apprentissage et les autres`,
  sexe:         (col) => `Répartition par ${col}`,
  voeu:         (col) => `Quelle est la moyenne de vœux confirmés ?`,
};
// Ordre de priorité d'affichage (les premiers kinds trouvés dans cet ordre
// passent en premier) — reflète ce qui est le plus souvent demandé en usage
// SAIO (publics, puis géo/formation, puis admission/vœux).
const SUGGESTION_KIND_PRIORITY = ['boursier', 'zone_basque', 'apprentissage', 'academie', 'formation', 'bac_series', 'departement', 'commune', 'sexe', 'admission', 'voeu'];

// Construit une question de synthèse complète et structurée, adaptée aux
// dimensions réellement présentes dans la table Grist connectée.
// Au lieu de "Résume en 5 points" (trop générique, limite arbitraire),
// on demande explicitement chaque axe d'analyse reconnu par le moteur,
// avec le vrai nom des colonnes pour ancrer Albert sur la structure réelle.
function buildSyntheseGlobaleQuestion() {
  const table = (typeof getActiveQueryTables === 'function') ? (getActiveQueryTables() || [])[0] : ((typeof buildGristQueryTable === 'function') ? buildGristQueryTable() : null);
  if (!table || !table.headers || !table.headers.length) {
    return 'Fais une synthèse complète de ce jeu de données : effectifs globaux, profil des candidats, répartition des formations et géographie.';
  }

  const headers = table.headers;
  const kindFn = (typeof window.plannerColumnKind === 'function') ? window.plannerColumnKind : () => 'generic';

  // Collecter les colonnes reconnues par axe
  const axes = {};
  headers.forEach(col => {
    const kind = kindFn(col);
    if (!axes[kind]) axes[kind] = col;
  });

  // Construire les axes de synthèse selon ce qui est disponible
  const parts = [];
  parts.push(`Effectifs globaux : nombre total de candidats et répartition principale.`);

  if (axes.zone_basque) parts.push(`Candidats de la zone "${axes.zone_basque}" : effectif et part du total.`);
  if (axes.formation) parts.push(`Répartition par "${axes.formation}" : les grands groupes et leurs parts.`);
  if (axes.academie) parts.push(`Répartition géographique par "${axes.academie}" : les principales académies.`);
  if (axes.boursier) parts.push(`Profil social : part des boursiers ("${axes.boursier}") et des non-boursiers.`);
  if (axes.bac_series) parts.push(`Série du baccalauréat ("${axes.bac_series}") : répartition générale/professionnelle/technologique.`);
  if (axes.apprentissage) parts.push(`Part des apprentis ("${axes.apprentissage}").`);
  if (axes.voeu || axes.nb_voeux) parts.push(`Vœux confirmés ("${axes.voeu || axes.nb_voeux}") : moyenne et médiane.`);
  if (axes.admission) parts.push(`Taux de réponse favorable ("${axes.admission}").`);
  if (axes.sexe) parts.push(`Répartition par "${axes.sexe}".`);

  // Ne pas inclure les noms de colonnes bruts dans la question affichée :
  // le planner les reconnaîtrait comme des requêtes de données et intercepterait
  // la question au lieu de la passer à Albert pour une réponse narrative.
  // On décrit les axes en langage naturel générique, Albert saura les retrouver
  // grâce au contexte de la table transmis séparément.
  const axeLabels = [];
  if (axes.zone_basque) axeLabels.push('candidats par zone géographique spécifique');
  if (axes.formation) axeLabels.push('grands groupes de formation d\'accueil');
  if (axes.academie) axeLabels.push('répartition par académie d\'accueil');
  if (axes.boursier) axeLabels.push('profil social (boursiers / non-boursiers)');
  if (axes.bac_series) axeLabels.push('série du baccalauréat');
  if (axes.apprentissage) axeLabels.push('part des apprentis');
  if (axes.voeu || axes.nb_voeux) axeLabels.push('nombre de vœux confirmés (moyenne et médiane)');
  if (axes.admission) axeLabels.push('taux de réponse favorable');
  if (axes.sexe) axeLabels.push('répartition par sexe');

  const axesPart = axeLabels.length
    ? ` en couvrant : effectifs globaux, ${axeLabels.join(', ')}.`
    : ' en couvrant les principaux axes du jeu de données.';

  return `Fais une synthèse complète de ce jeu de données Parcoursup${axesPart} Donne des chiffres précis pour chaque axe, sans te limiter à 5 points.`;
}

function buildDynamicSuggestions(max = 6) {
  if (typeof window.plannerColumnKind !== 'function' || typeof buildGristQueryTable !== 'function') return null;
  // Important : on passe par buildGristQueryTable() plutôt que gristRecords brut.
  // Cas fréquent (Grist alimenté depuis un import Excel) : les clés réelles de
  // gristRecords sont génériques ("A", "B", "C"...) et les vrais intitulés de
  // colonnes vivent dans la première ligne de données. buildGristQueryTable()
  // sait déjà reconstruire les bons en-têtes dans ce cas (voir documents.js) —
  // le Data Engine s'en sert pour ses propres réponses, les suggestions doivent
  // faire de même pour rester cohérentes avec ce que l'utilisateur voit ensuite.
  // Table Grist si c'est la source choisie, sinon la source active (open data, fichier)
  const useGrist = (typeof getActiveSourceKind !== 'function') || getActiveSourceKind() === 'grist';
  let table = useGrist ? buildGristQueryTable() : null;
  if ((!table || !table.headers || !table.headers.length) && typeof getActiveQueryTables === 'function') table = (getActiveQueryTables() || [])[0] || null;
  if (!table || !table.headers || !table.headers.length) return null;
  // v27.6.28 — base d'affectation (table de vœux) : des questions sur les élèves, l'affectation et les formations demandées
  if (typeof suggestionsAffectation === 'function') { const sa = suggestionsAffectation(table, max); if (sa && sa.length) return sa; }
  const fields = table.headers.filter(f => f !== 'id' && f !== 'manualSort');
  const seenKinds = new Map(); // kind -> nom de colonne (le premier rencontré dans l'ordre du schéma)
  fields.forEach(col => {
    const kind = window.plannerColumnKind(col);
    if (SUGGESTION_TEMPLATES[kind] && !seenKinds.has(kind)) seenKinds.set(kind, col);
  });
  if (!seenKinds.size) return null;
  const ordered = SUGGESTION_KIND_PRIORITY.filter(k => seenKinds.has(k));
  // Sécurité : si un kind reconnu n'est pas dans la liste de priorité (ajout futur
  // dans planner.js oublié ici), on l'ajoute quand même en fin de liste plutôt
  // que de le perdre silencieusement.
  seenKinds.forEach((_, k) => { if (!ordered.includes(k)) ordered.push(k); });
  return ordered.slice(0, max).map(kind => SUGGESTION_TEMPLATES[kind](seenKinds.get(kind)));
}

function renderSuggestions() {
  const wrap = document.getElementById('suggestions');
  if (!wrap) return; // #suggestions ne vit que dans l'empty-state (session sans messages) — voir sessions.js renderActiveSession
  wrap.innerHTML = '';
  const dynamic = buildDynamicSuggestions();
  const list = (dynamic && dynamic.length) ? dynamic : SUGGESTIONS;
  list.forEach(s => {
    const chip = document.createElement('div');
    chip.className = 'sugg-chip';
    chip.textContent = s;
    chip.onclick = () => { document.getElementById('chat-input').value = s; sendMessage(); };
    wrap.appendChild(chip);
  });
}

// Bandeau compact d'exemples de questions, affiché en permanence sous la zone
// de saisie (contrairement aux chips de l'empty-state qui disparaissent dès
// la première question). Objectif : un utilisateur peu familier des données
// peut toujours voir "comment formuler une question qui marche", même en
// pleine conversation. Limité à 3 exemples pour rester discret.
function renderMiniSuggestions() {
  const wrap = document.getElementById('mini-suggestions');
  if (!wrap) return;
  wrap.innerHTML = '';
  const dynamic = buildDynamicSuggestions(3);
  const list = (dynamic && dynamic.length) ? dynamic : SUGGESTIONS.slice(0, 3);
  list.forEach(s => {
    const chip = document.createElement('div');
    chip.className = 'mini-sugg-chip';
    chip.textContent = s;
    chip.title = s; // texte complet au survol si tronqué par max-width
    chip.onclick = () => { document.getElementById('chat-input').value = s; sendMessage(); };
    wrap.appendChild(chip);
  });
}
renderSuggestions();
renderMiniSuggestions();
updateSourceHub();


/* ═══════════════════════ CHAT ═══════════════════════ */
function handleKeydown(e) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
}

function buildContext(localAnalysis = null) {
  // Documents texte hérités (anciens imports) : inclus seulement s'ils ont été
  // sélectionnés. Les données analysées viennent de la source active.
  const docsToUse = documents.filter(d => selectedDocIds.has(d.id) && d.status === 'ok');

  let context = '';
  docsToUse.forEach(doc => {
    let content = doc.content;
    // Limiter chaque doc à ~150000 caractères (~37000 tokens) : le modèle openweight-large
    // dispose d'une fenêtre de contexte de 128000 tokens, ce qui laisse de la marge pour
    // plusieurs gros fichiers tabulaires (Excel/CSV) tout en gardant de la place pour
    // le prompt système, l'historique et la question.
    if (content.length > 150000) content = content.slice(0, 150000) + '\n[...contenu tronqué...]';
    context += `\n\n=== DOCUMENT: ${doc.name} ===\n${content}`;
  });

  if (localAnalysis && localAnalysis.text) {
    context += `

${localAnalysis.text}
`;
  }

  const activeTable = (typeof getActiveQueryTables === 'function') ? (getActiveQueryTables() || [])[0] : null;
  if (activeTable) {
    context += `\n\nSOURCE ACTIVE (choisie par l'utilisateur) : ${typeof activeSourceLabel === 'function' ? activeSourceLabel() : activeTable.name}. Réponds uniquement à partir de cette source et rappelle-la en une ligne dans ta réponse.`;
    // v27.6.30 — colonnes nominatives retirées de la synthèse et de l'aperçu envoyés à Albert
    const tableAlbert = typeof tableSansNominatives === 'function' ? tableSansNominatives(activeTable) : activeTable;
    context += `\n\n${buildFullTableSynthesis(tableAlbert, localAnalysis?.question || '')}`;
    const fields = tableAlbert.headers || [];
    const preview = (tableAlbert.objects || []).slice(0, 12).map(r => fields.map(f => r[f]).join(' | ')).join('\n');
    context += `\n\n=== APERÇU (12 premières lignes, seulement illustratif) ===\nColonnes : ${fields.join(' | ')}\n${preview}`;
    if ((tableAlbert._nominativesRetirees || []).length) context += `\n(Colonnes nominatives non transmises, par confidentialité : ${tableAlbert._nominativesRetirees.join(', ')}. Ne cite jamais de nom de personne.)`;
  }

  return context.trim();
}




/**
 * T4 — Vérifie que lastExecution est cohérent avec la question courante.
 * Retourne false si l'exec porte sur un périmètre incompatible (ex: basques alors
 * que la question parle de boursiers), pour éviter la contamination de contexte.
 * Exposée globalement pour être testable en console.
 */
function _isExecCompatibleWithQuestion(exec, question) {
  if (!exec || !exec.plan) return false;

  const q = (question || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  // Mots-clés extraits du plan (filtres + compareGroups)
  const planLabels = [
    ...(exec.plan.filters      || []).map(f => f.label || ''),
    ...(exec.plan.compareGroups|| []).map(g => g.label || ''),
  ]
    .join(' ')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (!planLabels.trim()) return true; // pas de labels → on ne peut pas trancher, on accepte

  // Groupes de termes incompatibles : si le plan contient un terme d'un groupe
  // et que la question contient un terme d'un AUTRE groupe, c'est incompatible.
  const INCOMPATIBLE_GROUPS = [
    ['basque', 'pays basque', 'bayonne', 'biarritz', 'pau'],
    ['boursier', 'boursiers', 'non-boursier', 'non-boursiers', 'bourse'],
    ['apprenti', 'apprentis', 'apprentissage'],
    ['neo', 'neo-bachelier', 'neo bachelier'],
  ];

  for (const group of INCOMPATIBLE_GROUPS) {
    const planHasGroup  = group.some(t => planLabels.includes(t));
    const queryHasGroup = group.some(t => q.includes(t));
    if (planHasGroup && !queryHasGroup) {
      // Le plan est centré sur ce groupe mais la question n'en parle pas → incompatible
      // Sauf si la question est générique (pas d'autre groupe mentionné)
      const questionMentionsOtherGroup = INCOMPATIBLE_GROUPS
        .filter(g => g !== group)
        .some(g => g.some(t => q.includes(t)));
      if (questionMentionsOtherGroup) return false;
    }
  }

  return true;
}
window._isExecCompatibleWithQuestion = _isExecCompatibleWithQuestion;

async function sendMessage() {
  const input = document.getElementById('chat-input');
  const question = input.value.trim();
  if (!question) return;

  const emptyState = document.getElementById('empty-state');
  if (emptyState) emptyState.style.display = 'none';
  input.value = '';

  addMessage('user', question);

  const loadingId = 'loading_' + Date.now();
  addLoadingMessage(loadingId, question);

  const filterContextText = [...chatHistory.slice(-4).map(m => m.content), question].join('\n');
  // v27.16 — comparaison entre sessions : charger la session demandée (ex. 2024) avant le calcul
  if (typeof preparerSessionsDemandees === 'function') { try { await preparerSessionsDemandees(question); } catch (e) { console.warn('[Sessions]', e.message); } }
  let dataPlan = detectDataEnginePlan(question, filterContextText);
  const dataBlockId = dataPlan ? ('blk_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7)) : null;
  if (dataPlan && dataBlockId) dataPlan.blockId = dataBlockId;
  const dataExecution = dataPlan ? runDataEnginePlan(dataPlan) : null;
  const localAnalysis = executeLocalDataQuery(question, filterContextText);

  if (dataExecution && shouldAnswerLocallyWithoutAlbert(dataExecution) && !isInfographicRequest(question)) {
    removeLoadingMessage(loadingId);
    // v27.7 — « Formation non trouvée » : rien à exporter ni à mettre en infographie
    const _introuvable = dataExecution.kind === 'unresolved';
    // v27.5.62 — message « impression en PDF » : pas de boutons (il n'y a rien à exporter de plus)
    const _msgEl = addMessage('assistant', dataExecution.html, { dataExecution, question, noActions: _introuvable || dataExecution.kind === 'pdf' || dataExecution.kind === 'message' });
    // v27.6.25 — double lecture par Albert (en arrière-plan, ne fait pas attendre) : avertissement si désaccord important
    if (typeof verifierLecture === 'function' && _msgEl) {
      // questions précédentes seulement pour une relance (une question complète n'hérite de rien)
      const _relance = ((dataExecution.plan && dataExecution.plan.filtresRepris) || []).length > 0 || (typeof isFollowUpQuestion === 'function' && isFollowUpQuestion(question));
      const _precedentes = _relance ? chatHistory.filter(m => m.role === 'user').slice(-2).map(m => String(m.content || '')) : [];
      verifierLecture({ exec: dataExecution, questions: [..._precedentes, question], bubble: _msgEl.querySelector ? _msgEl.querySelector('.msg-bubble') : null });
    }
    // v27.17 — question non comprise : notée dans « À revoir » (reste dans le navigateur)
    if (_introuvable && typeof enregistrerRetour === 'function') enregistrerRetour({ type: 'non_compris', question, outil: 'arrêt', perimetre: String(dataExecution.text || '').slice(0, 300) });
    chatHistory.push({ role: 'user', content: question });
    const deCtx = dataEngineResultToContext(dataExecution);
    chatHistory.push({ role: 'assistant', content: deCtx });
    // Enregistre le bloc pour le compositeur d'infographie
    const _skipTools = ['chart_current', 'export_excel', 'export_csv', 'export_pdf'];
    const sDE = getCurrentSession();
    if (sDE && deCtx && deCtx.length > 20 && !_introuvable && !_skipTools.includes(dataExecution.plan?.tool)) {
      try {
        sDE.dataBlocks = sDE.dataBlocks || [];
        const blkTitle = (typeof extractBlockTitle === 'function')
          ? extractBlockTitle(dataExecution, question)
          : (question.length > 64 ? question.slice(0, 63) + '…' : question);
        sDE.dataBlocks.push({ id: dataExecution.plan?.blockId || dataBlockId || ('blk_' + Date.now()), title: blkTitle, originalTitle: blkTitle, question, dataContext: deCtx });
        scheduleSessionsSave();
      } catch(e) {
        console.warn('[dataBlocks] Erreur lors de l\'enregistrement du bloc:', e);
      }
    }
    return;
  }

  if (isInfographicRequest(question)) {
    try {
      // dataExecution est null quand la question est "infographie" (pas une question Data Engine).
      // On utilise le dernier résultat local disponible en session pour alimenter le contexte.
      const _lastExec = typeof getDataEngineState === 'function' ? getDataEngineState().lastExecution : null;
      const _infExec = dataExecution ||
        (_isExecCompatibleWithQuestion(_lastExec, question) ? _lastExec : null);
      const html = await generateInfographicWithAlbert(question, localAnalysis, _infExec);
      removeLoadingMessage(loadingId);
      addInfographicMessage(html, 'Infographie Albert');
      chatHistory.push({ role: 'user', content: question });
      return;
    } catch (e) {
      removeLoadingMessage(loadingId);
      addMessage('assistant', `<p style="color:var(--rouge)"><strong>Erreur pendant la génération de l'infographie</strong><br>${e.message}</p>`);
      return;
    }
  }

  const context = buildContext(localAnalysis);
  const knowledgeContext = buildParcoursupKnowledgeContext(question, context);
  const openDataContext = buildOpenDataReferenceContext(question);
  const systemPrompt = `Tu es un assistant d'analyse documentaire pour un agent du ministère de l'Éducation nationale (SAIO Bordeaux). Tu réponds en français, de manière factuelle, précise et structurée.

${PARCOURSUP_GLOSSAIRE}

Consignes pour la qualité de l'analyse :
- Va au fond du sujet : ne te limite pas à une reformulation superficielle, identifie les informations concrètes, chiffres, dates, noms, conditions ou exceptions pertinentes pour la question posée.
- Quand plusieurs documents sont fournis, indique de quel document provient chaque information (ex: "Selon [nom du document]...").
- Si une information est ambiguë, incomplète ou contradictoire entre documents, signale-le explicitement plutôt que de trancher arbitrairement.
- Si le contexte contient une section "Statistiques par colonne" précédée de la mention "calculées sur L'INTÉGRALITÉ", considère ces chiffres comme exacts et définitifs : ne les recalcule pas et ne les remets pas en doute à partir de l'échantillon de lignes fourni juste après, qui n'est là qu'à titre illustratif.
- Si le contexte contient une section "Tableaux croisés", c'est là qu'il faut chercher la réponse à toute question portant sur un sous-groupe (ex: "parmi les candidats X", "pour les boursiers", "dans la zone Y") — ne réponds JAMAIS "cette information n'est pas disponible" sur ce type de question sans avoir d'abord vérifié si le sous-groupe demandé y figure. Si le sous-groupe exact n'y figure pas (ex: croisement non calculé pour cette colonne précise), dis-le explicitement et indique quels croisements sont disponibles à la place.
- Si le contexte contient une section "RÉSULTAT CALCULÉ LOCALEMENT", ce résultat prime sur tous les autres éléments : il a été calculé par le widget directement sur les lignes brutes Grist ou Excel. Utilise-le tel quel pour répondre, avec les effectifs et pourcentages fournis.
- Si la question demande un résumé, une synthèse ou une description générale du fichier, utilise en priorité la section "SYNTHÈSE AUTOMATIQUE SUR TABLE COMPLÈTE" : elle est calculée sur toutes les lignes Grist/Excel, contrairement à l'aperçu qui est seulement illustratif.
- Quand un filtre local indique "≠ Bordeaux", il signifie bien que les lignes de l'académie de Bordeaux ont été exclues ; ne transforme pas cette requête en taux de sortie ni en analyse de mobilité si l'utilisateur demande seulement une répartition.
- Base-toi UNIQUEMENT sur le contexte fourni ci-dessous — si l'information n'y est pas, dis-le clairement plutôt que d'inventer.
- CHIFFRES (règle absolue) : n'écris AUCUN nombre (effectif, pourcentage, moyenne, rang, capacité, taux) qui ne figure pas tel quel dans le contexte ci-dessous ou dans la question. Ne fais aucun calcul toi-même (ni somme, ni différence, ni pourcentage, ni estimation, ni ordre de grandeur). Si le chiffre demandé n'est pas dans le contexte, écris que le widget ne l'a pas calculé et propose une question de comptage à poser (par exemple « combien de … »). Chaque chiffre de ta réponse est vérifié automatiquement ; un chiffre absent du contexte est signalé à l'agent comme non fiable.
- PÉRIMÈTRE : quand tu reprends un chiffre calculé par le widget, recopie aussi la ligne « Périmètre : … » qui l'accompagne (données, nombre de lignes retenues, filtres). N'attribue jamais un chiffre à un autre périmètre que le sien.
- Utilise des balises HTML simples dans ta réponse (h4, p, ul, li, strong) pour structurer le contenu.
- Si des RÉFÉRENCES MÉTIER PARCOURSUP sont fournies ci-dessous, utilise-les comme règles d'interprétation. Ne cite pas une règle Parcoursup absente des références ; si la règle manque, dis-le.

${knowledgeContext ? knowledgeContext + "\n\n" : ""}${openDataContext ? openDataContext + "\n\n" : ""}CONTEXTE DOCUMENTAIRE :
${context || "(Aucun document chargé)"}`;

  try {
    const response = await fetch(albertConfig.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: albertConfig.model,
        // v27.6.30 — valeurs nominatives (nom, prénom, date de naissance…) masquées avant l'envoi
        messages: (typeof messagesPourAlbert === 'function' ? messagesPourAlbert : (x => x))([
          { role: 'system', content: systemPrompt },
          ...chatHistory.slice(-6),
          { role: 'user', content: question }
        ]),
        temperature: 0.3
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Erreur ${response.status} : ${errText.slice(0,200)}`);
    }

    const data = await response.json();
    const answer = data.choices?.[0]?.message?.content || 'Aucune réponse reçue.';

    // v27.9 — chaque nombre de la réponse d'Albert est comparé aux données qui lui ont été fournies
    // (consignes + contexte, résultats calculés par le widget, questions de l'agent). Les réponses
    // précédentes d'Albert ne comptent pas comme source : un chiffre inventé ne peut pas se « valider » lui-même.
    const sourcesChiffres = [systemPrompt, ...chatHistory.slice(-6)
      .filter(m => m.role === 'user' || String(m.content || '').startsWith('=== DATA ENGINE'))
      .map(m => m.content)];
    const verifChiffres = (typeof verifierChiffresAlbert === 'function') ? verifierChiffresAlbert(answer, sourcesChiffres, question) : null;
    const answerAnnote = (verifChiffres && typeof annoterReponseAlbert === 'function') ? annoterReponseAlbert(answer, verifChiffres) : answer;
    // v27.19 — dates venant de fiches d'une session passée : bandeau sous la réponse
    const answerAffiche = answerAnnote + ((typeof bandeauCalendrierKB === 'function') ? bandeauCalendrierKB(answer) : '');

    removeLoadingMessage(loadingId);
    addMessage('assistant', answerAffiche);

    chatHistory.push({ role: 'user', content: question });
    chatHistory.push({ role: 'assistant', content: answer });

    // Enregistre la réponse Albert comme bloc composable
    const sAlbert = getCurrentSession();
    // v27.9 — une réponse avec des chiffres non vérifiés n'alimente pas les infographies
    const chiffresDouteux = !!(verifChiffres && verifChiffres.inconnus.length);
    // v27.17 — chiffres d'Albert non vérifiés : notés dans « À revoir »
    if (chiffresDouteux && typeof enregistrerRetour === 'function') enregistrerRetour({ type: 'chiffres_douteux', question, outil: 'albert', chiffre: verifChiffres.inconnus.map(x => x.affiche).join(' · ') });
    if (sAlbert && answer && answer.length > 80 && !chiffresDouteux) {
      try {
        sAlbert.dataBlocks = sAlbert.dataBlocks || [];
        const plainCtx = answer.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        const blkTitle = question.length > 64 ? question.slice(0, 63) + '…' : question;
        sAlbert.dataBlocks.push({ id: 'blk_' + Date.now(), title: blkTitle, originalTitle: blkTitle, question, dataContext: plainCtx });
        scheduleSessionsSave();
      } catch(e) {
        console.warn('[dataBlocks] Erreur lors de l\'enregistrement du bloc Albert:', e);
      }
    }

  } catch (e) {
    removeLoadingMessage(loadingId);
    const isNetworkError = /NetworkError|Failed to fetch|TypeError/i.test(e.message);
    const hint = isNetworkError
      ? "La requête n'a pas atteint le serveur (blocage CORS, réseau, ou pare-feu probable — pas un souci de clé API). Ouvrez la console du navigateur (F12 → Console/Réseau) pour voir le détail exact."
      : "Vérifiez votre clé API et l'endpoint dans les paramètres (⚙️).";
    addMessage('assistant', `<p style="color:var(--rouge)"><strong>Erreur de connexion à Albert API</strong><br>${e.message}</p><p style="font-size:11px;color:var(--gris3)">${hint}</p>`);
  }
}

function addMessage(role, content, opts = {}) {
  const wrap = document.getElementById('chat-messages');
  if (!wrap) return;
  const msg = document.createElement('div');
  msg.className = 'msg ' + role;
  const bubble = document.createElement('div');
  bubble.className = 'msg-bubble';
  if (role === 'user') {
    bubble.textContent = content;
  } else {
    bubble.innerHTML = content;
    if (typeof enhanceEditableDataTitles === 'function') enhanceEditableDataTitles(bubble);
  }
  msg.appendChild(bubble);
  if (role === 'assistant' && !opts.noActions) msg.appendChild(buildCopilotActionBar(bubble, opts.dataExecution || null, opts.question || ''));
  wrap.appendChild(msg);
  wrap.scrollTop = wrap.scrollHeight;
  if (opts.record !== false) {
    recordSessionMessage(role === 'user'
      ? { type: 'text', role, text: content }
      : { type: 'html', role, html: content });
  }
  return msg;
}

function _deFindTitleEl(btn) {
  return btn ? btn.closest('h4.de-block-title') : null;
}

function _deTitleTextEl(h4) {
  return h4 ? h4.querySelector('.de-block-title-text') : null;
}

function _deLookupPersistedBlockTitle(blockId) {
  const session = (typeof getCurrentSession === 'function') ? getCurrentSession() : null;
  const override = session?.blockTitleOverrides?.[blockId];
  if (override) return override;
  const sb = session?.dataBlocks?.find(b => b && b.id === blockId);
  if (sb?.title) return sb.title;
  const gb = Array.isArray(window._copilotDataBlocks) ? window._copilotDataBlocks.find(b => b && b.id === blockId) : null;
  return gb?.title || null;
}

function enhanceEditableDataTitles(root) {
  if (!root) return;
  root.querySelectorAll('h4.de-block-title[data-block-id]').forEach(h4 => {
    const blockId = h4.getAttribute('data-block-id');
    const txt = _deTitleTextEl(h4);
    const persisted = _deLookupPersistedBlockTitle(blockId);
    if (txt && persisted && txt.textContent !== persisted) txt.textContent = persisted;
  });
}
window.enhanceEditableDataTitles = enhanceEditableDataTitles;

function _dePersistBlockTitle(blockId, title, originalTitle) {
  if (!blockId) return;
  const session = (typeof getCurrentSession === 'function') ? getCurrentSession() : null;
  if (session) {
    session.blockTitleOverrides = session.blockTitleOverrides || {};
    session.blockTitleOverrides[blockId] = title;
    if (Array.isArray(session.dataBlocks)) {
      const sb = session.dataBlocks.find(b => b && b.id === blockId);
      if (sb) { sb.originalTitle = sb.originalTitle || originalTitle || sb.title; sb.title = title; }
    }
    session.updatedAt = new Date().toISOString();
  }
  if (Array.isArray(window._copilotDataBlocks)) {
    const gb = window._copilotDataBlocks.find(b => b && b.id === blockId);
    if (gb) { gb.originalTitle = gb.originalTitle || originalTitle || gb.title; gb.title = title; }
  }
  if (typeof scheduleSessionsSave === 'function') scheduleSessionsSave();
}

function _deStartRenameBlockTitle(btn) {
  const h4 = _deFindTitleEl(btn);
  const txt = _deTitleTextEl(h4);
  if (!h4 || !txt || h4.querySelector('.de-block-title-input')) return;
  const current = txt.textContent.trim();
  const input = document.createElement('input');
  input.className = 'de-block-title-input';
  input.value = current;
  txt.replaceWith(input);
  input.focus();
  input.select();
  const commit = () => {
    const value = input.value.replace(/\s+/g, ' ').trim() || current;
    const span = document.createElement('span');
    span.className = 'de-block-title-text';
    span.textContent = value;
    input.replaceWith(span);
    _dePersistBlockTitle(h4.getAttribute('data-block-id'), value, h4.getAttribute('data-original-title') || current);
  };
  input.addEventListener('keydown', ev => {
    if (ev.key === 'Enter') { ev.preventDefault(); commit(); }
    if (ev.key === 'Escape') { ev.preventDefault(); input.value = current; commit(); }
  });
  input.addEventListener('blur', commit, { once: true });
}
window._deStartRenameBlockTitle = _deStartRenameBlockTitle;

function _deResetBlockTitle(btn) {
  const h4 = _deFindTitleEl(btn);
  if (!h4) return;
  const original = h4.getAttribute('data-original-title') || 'Résultat';
  const input = h4.querySelector('.de-block-title-input');
  if (input) {
    const span = document.createElement('span');
    span.className = 'de-block-title-text';
    span.textContent = original;
    input.replaceWith(span);
  } else {
    const txt = _deTitleTextEl(h4);
    if (txt) txt.textContent = original;
  }
  _dePersistBlockTitle(h4.getAttribute('data-block-id'), original, original);
}
window._deResetBlockTitle = _deResetBlockTitle;

function addLoadingMessage(id, question = '') {
  const wrap = document.getElementById('chat-messages');
  if (!wrap) return;
  const msg = document.createElement('div');
  msg.className = 'msg assistant';
  msg.id = id;
  const label = buildLoadingLabel(question);
  msg.innerHTML = `<div class="msg-bubble"><div class="loading-msg"><div class="spinner"></div>${escapeHtml(label)}</div></div>`;
  wrap.appendChild(msg);
  wrap.scrollTop = wrap.scrollHeight;
}

// Message de chargement adapté au type de question, pour que l'utilisateur
// comprenne ce qui se passe pendant l'attente plutôt qu'un texte générique
// figé ("Albert analyse les documents…") qui ne correspond pas toujours à
// ce qui est réellement en train de se calculer.
function buildLoadingLabel(question) {
  if (typeof isInfographicRequest === 'function' && isInfographicRequest(question)) {
    return 'Composition de l\'infographie…';
  }
  if (typeof isExportCurrentRequest === 'function' && isExportCurrentRequest(question)) {
    return 'Préparation de l\'export…';
  }
  if (typeof isDataEngineQuestion === 'function' && isDataEngineQuestion(question)) {
    const gristActive = (typeof getActiveSourceKind === 'function') ? getActiveSourceKind() === 'grist' : (gristRecords && gristRecords.length > 0);
    return gristActive ? 'Calcul sur les données Grist…' : 'Analyse des données…';
  }
  return 'Albert analyse les documents…';
}

function removeLoadingMessage(id) {
  const el = document.getElementById(id);
  if (el) el.remove();
}

/* ═══════════════════════ AUTO-RESIZE TEXTAREA ═══════════════════════ */
const textarea = document.getElementById('chat-input');
if (textarea) {
  textarea.addEventListener('input', () => {
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(textarea.scrollHeight, 120) + 'px';
  });
}

/* ═══════════════════════ VIEWER DE DOCUMENT ═══════════════════════ */
let viewerCurrentDocId = null;

function openViewer(docId, e) {
  if (e) e.stopPropagation();
  const doc = documents.find(d => d.id === docId);
  if (!doc) return;

  viewerCurrentDocId = docId;
  document.getElementById('viewer-title').textContent = doc.name;

  const sizeKb = doc.content ? Math.round(doc.content.length / 1024) : 0;
  const charCount = doc.content ? doc.content.length.toLocaleString('fr-FR') : 0;

  if (doc.status === 'loading') {
    document.getElementById('viewer-sub').textContent = 'Extraction en cours…';
    document.getElementById('viewer-body').innerHTML = `<div style="text-align:center;padding:40px;color:var(--gris3)"><div class="spinner" style="margin:0 auto 12px"></div>Extraction du contenu en cours…</div>`;
    document.getElementById('viewer-meta-info').textContent = '';
  } else if (doc.status === 'error') {
    document.getElementById('viewer-sub').textContent = 'Erreur d\'extraction';
    document.getElementById('viewer-body').innerHTML = `<div style="color:var(--rouge);padding:20px;text-align:center">⚠️ ${doc.error || 'Extraction impossible'}</div>`;
    document.getElementById('viewer-meta-info').textContent = '';
  } else {
    document.getElementById('viewer-sub').textContent = `${doc.type.toUpperCase()} · ${sizeKb} Ko extraits · contenu envoyé à Albert lors des questions`;
    document.getElementById('viewer-body').textContent = doc.content || '(contenu vide)';
    document.getElementById('viewer-meta-info').textContent = `${charCount} caractères`;
  }

  document.getElementById('viewer-search-input').value = '';
  document.getElementById('viewer-overlay').classList.add('show');
}

function closeViewer() {
  document.getElementById('viewer-overlay').classList.remove('show');
  viewerCurrentDocId = null;
}

function searchInViewer(query) {
  const doc = documents.find(d => d.id === viewerCurrentDocId);
  if (!doc || doc.status !== 'ok') return;
  const body = document.getElementById('viewer-body');

  if (!query.trim()) {
    body.textContent = doc.content;
    return;
  }

  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(escaped, 'gi');
  const escapedContent = doc.content
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const highlighted = escapedContent.replace(regex, m => `<mark class="viewer-highlight">${m}</mark>`);
  body.innerHTML = highlighted;

  const firstMark = body.querySelector('mark');
  if (firstMark) firstMark.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function copyViewerContent() {
  const doc = documents.find(d => d.id === viewerCurrentDocId);
  if (!doc || !doc.content) return;
  navigator.clipboard.writeText(doc.content).then(() => {
    const btn = document.querySelector('.btn-copy-content');
    const original = btn.textContent;
    btn.textContent = '✓ Copié';
    setTimeout(() => btn.textContent = original, 1500);
  });
}

// Met à jour le viewer en direct si le document affiché finit son extraction
const originalRenderDocs = renderDocs;
renderDocs = function() {
  originalRenderDocs();
  if (viewerCurrentDocId && document.getElementById('viewer-overlay').classList.contains('show')) {
    const doc = documents.find(d => d.id === viewerCurrentDocId);
    if (doc && doc.status !== 'loading') openViewer(viewerCurrentDocId);
  }
};


