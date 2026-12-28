import * as pdfjsLib from './vendor/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;

const testRun = new URLSearchParams(location.search).has('test-run');
const storage = testRun ? sessionStorage : localStorage;
const VAULT_KEY = testRun ? 'pennywise-test-run-vault' : 'pennywise-v2-vault';
const LEGACY_KEY = testRun ? 'pennywise-test-run-legacy' : 'pennywise-v1';
if (testRun) { storage.removeItem(VAULT_KEY); storage.removeItem(LEGACY_KEY); }
const PBKDF2_ITERATIONS = 310000;
const defaultCurrencies = ['USD', 'EUR', 'PLN', 'TRY'];
const categories = ['Groceries', 'Transport', 'Restaurant', 'Shopping', 'Health', 'Services', 'Travel', 'Utilities', 'Entertainment', 'Other'];
const icons = {Groceries:'◒', Restaurant:'♨', Transport:'↗', Shopping:'◇', Utilities:'▤', Health:'✚', Entertainment:'✧', Travel:'⌁', Services:'⚙', Other:'•'};
let state = emptyState();
let cryptoKey = null;
let pendingImports = [];
let showAllExpenses = false;
let unlockTimer = null;
let pdfReadInProgress = false;
let toastTimer = null;
let breakdownPeriod = 'month';
let activeBreakdownCategory = '';
let selectedCategoryTransactionIds = new Set();
let moveTransactionIds = [];
let viewed = new Date();
viewed = new Date(viewed.getFullYear(), viewed.getMonth(), 1);

function emptyState() { return { expenses: [], goals: [], currency: 'USD', currencies: [...defaultCurrencies] }; }
function isCurrencyCode(value) {
  const code = String(value || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return false;
  try { new Intl.NumberFormat(undefined, { style: 'currency', currency: code }).format(1); return true; } catch { return false; }
}
function normalizeState(saved = {}) {
  const currency = isCurrencyCode(saved.currency) ? saved.currency.toUpperCase() : 'USD';
  const expenses = (Array.isArray(saved.expenses) ? saved.expenses : []).map(x => ({ ...x, category: categoryFor(`${x.note || ''} ${x.category || ''}`, x.category), currency: isCurrencyCode(x.currency) ? x.currency.toUpperCase() : currency }));
  const goals = (Array.isArray(saved.goals) ? saved.goals : []).map(x => ({ ...x, currency: isCurrencyCode(x.currency) ? x.currency.toUpperCase() : currency }));
  const currencies = [...new Set([...defaultCurrencies, ...(Array.isArray(saved.currencies) ? saved.currencies : []), currency, ...expenses.map(x => x.currency), ...goals.map(x => x.currency)].filter(isCurrencyCode).map(x => x.toUpperCase()))];
  return { expenses, goals, currency, currencies };
}
function b64(bytes) { let binary = ''; for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte); return btoa(binary); }
function unb64(value) { return Uint8Array.from(atob(value), c => c.charCodeAt(0)); }
async function deriveKey(passphrase, salt) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function encryptVault(value, key, salt) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(value));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  return { version: 2, iterations: PBKDF2_ITERATIONS, salt: b64(salt), iv: b64(iv), ciphertext: b64(encrypted) };
}
async function persistState() {
  if (!cryptoKey) throw new Error('Vault is locked');
  const current = JSON.parse(storage.getItem(VAULT_KEY));
  const record = await encryptVault(state, cryptoKey, unb64(current.salt));
  storage.setItem(VAULT_KEY, JSON.stringify(record));
  render();
}
function save() { return persistState().catch(err => { console.error(err); lockVault(); }); }
function money(n, code = state.currency) { return new Intl.NumberFormat(undefined, { style: 'currency', currency: code, maximumFractionDigits: 2 }).format(Number(n) || 0); }
function currencyName(code) { try { return new Intl.DisplayNames(undefined, { type: 'currency' }).of(code) || code; } catch { return code; } }
function currencySymbol(code = state.currency) { try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: code, currencyDisplay: 'symbol' }).formatToParts(0).find(x => x.type === 'currency')?.value || code; } catch { return code; } }
function monthKey(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
function monthName(d) { return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }); }
function inMonth(item, d) { return item.date?.slice(0, 7) === monthKey(d); }
function getMonthExpenses(d) { return state.expenses.filter(x => inMonth(x, d) && (x.currency || state.currency) === state.currency); }
function total(items) { return items.reduce((a, x) => a + Number(x.amount), 0); }
function escapeHtml(s = '') { return String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c])); }
function dateLabel(s) { return new Date(`${s}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); }

function render() {
  document.querySelector('#currency').value = state.currency;
  document.querySelector('#currencySymbol').textContent = currencySymbol();
  document.querySelector('#currencyList').innerHTML = state.currencies.map(code => `<option value="${escapeHtml(code)}" label="${escapeHtml(currencyName(code))}"></option>`).join('');
  const current = getMonthExpenses(viewed), prevDate = new Date(viewed.getFullYear(), viewed.getMonth() - 1, 1), prev = getMonthExpenses(prevDate);
  const now = new Date(), isCurrent = monthKey(viewed) === monthKey(now), currentSum = total(current), prevSum = total(prev);
  document.querySelector('#monthTitle').textContent = monthName(viewed);
  document.querySelector('#currentTotal').textContent = money(currentSum);
  const comparison = document.querySelector('#monthComparison');
  if (!prev.length) { comparison.textContent = current.length ? 'No expenses saved for the previous month in this currency' : 'Add expenses to see your month'; comparison.className = 'comparison'; }
  else { const delta = currentSum - prevSum, pct = prevSum ? Math.abs(delta / prevSum * 100) : 0; comparison.textContent = delta === 0 ? 'About the same as last month' : `${money(Math.abs(delta))} ${delta > 0 ? 'more' : 'less'} than last month${prevSum ? ` · ${Math.round(pct)}%` : ''}`; comparison.className = `comparison ${delta > 0 ? 'bad' : 'good'}`; }
  const days = isCurrent ? Math.max(1, now.getDate()) : new Date(viewed.getFullYear(), viewed.getMonth() + 1, 0).getDate();
  document.querySelector('#dailyAverage').textContent = money(currentSum / days);
  document.querySelector('#dailyCaption').textContent = isCurrent ? `Based on ${days} day${days === 1 ? '' : 's'} so far` : 'Average per calendar day';
  const progress = Math.min(100, prevSum ? currentSum / prevSum * 100 : 0);
  document.querySelector('#spendProgress').style.width = `${progress}%`;
  document.querySelector('#spendProgress').classList.toggle('over', currentSum > prevSum && prevSum > 0);
  document.querySelector('#progressText').textContent = prevSum ? `${Math.round(progress)}% of last month’s spend` : current.length ? 'Expenses recorded' : 'Monthly spending trend';
  document.querySelector('#previousTotalCaption').textContent = prevSum ? money(prevSum) : 'vs last month';
  const byCat = {}; current.forEach(x => byCat[x.category] = (byCat[x.category] || 0) + Number(x.amount));
  const ranked = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  document.querySelector('#topCategory').textContent = ranked[0]?.[0] || '—';
  document.querySelector('#topCategoryCaption').textContent = ranked[0] ? `${money(ranked[0][1])} this month` : 'Your biggest spending area';
  renderInsights(current, prev, ranked, isCurrent); renderExpenses(current); renderGoals(); renderBreakdown();
  document.querySelector('#todayLabel').textContent = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).toUpperCase();
}
const breakdownColors = {Groceries:'#7ea75a',Transport:'#4d8da0',Restaurant:'#d28552',Shopping:'#9e7db4',Health:'#d26e77',Services:'#7589b7',Travel:'#d2aa4f',Utilities:'#53a38b',Entertainment:'#c76eab',Other:'#a4aaa3'};
function localDateIso(date) { return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`; }
function dateMinusMonths(date, months) { const result = new Date(date.getFullYear(), date.getMonth(), 1); const day = date.getDate(); result.setMonth(result.getMonth() - months); return new Date(result.getFullYear(), result.getMonth(), Math.min(day, new Date(result.getFullYear(), result.getMonth()+1, 0).getDate())); }
function getBreakdownRange() {
  const end = localDateIso(new Date()); let start = end, label = '1 month';
  if (breakdownPeriod === 'week') { const d = new Date(); d.setDate(d.getDate()-6); start = localDateIso(d); label = 'Last 7 days'; }
  else if (breakdownPeriod === 'month') { start = localDateIso(dateMinusMonths(new Date(), 1)); label = 'Last 1 month'; }
  else if (breakdownPeriod === '3months' || breakdownPeriod === '6months' || breakdownPeriod === 'year') { const months = breakdownPeriod === 'year' ? 12 : Number(breakdownPeriod.slice(0,-6)); start = localDateIso(dateMinusMonths(new Date(), months)); label = breakdownPeriod === 'year' ? 'Last 1 year' : `Last ${months} months`; }
  else if (breakdownPeriod === 'all') { const dated = state.expenses.filter(x => (x.currency || state.currency) === state.currency && /^\d{4}-\d{2}-\d{2}$/.test(x.date || '')).map(x => x.date).sort(); start = dated[0] || end; label = 'All time'; }
  else { start = document.querySelector('#breakdownStart').value; const customEnd = document.querySelector('#breakdownEnd').value; label = 'Custom period'; if (!start || !customEnd || start > customEnd) return { start: '', end: '', label, error: 'Choose a valid start and end date.' }; return { start, end: customEnd, label }; }
  return { start, end, label };
}
function getBreakdownExpenses() { const range = getBreakdownRange(); return { range, expenses: range.start ? state.expenses.filter(x => (x.currency || state.currency) === state.currency && x.date >= range.start && x.date <= range.end) : [] }; }
function renderBreakdown() {
  const { range, expenses } = getBreakdownExpenses(), sums = Object.fromEntries(categories.map(c => [c, 0]));
  for (const item of expenses) sums[categories.includes(item.category) ? item.category : 'Other'] += Number(item.amount) || 0;
  const totalSpent = Object.values(sums).reduce((a,b) => a+b, 0), entries = categories.map(category => ({category, amount:sums[category], color:breakdownColors[category]})).filter(x => x.amount > 0).sort((a,b) => b.amount-a.amount);
  document.querySelector('#breakdownTotal').textContent = money(totalSpent);
  const pie = document.querySelector('#spendingPie'); let angle = 0;
  const stops = entries.map(x => { const end = angle + (totalSpent ? x.amount / totalSpent * 360 : 0); const stop = `${x.color} ${angle.toFixed(2)}deg ${end.toFixed(2)}deg`; angle = end; return stop; });
  pie.style.background = stops.length ? `conic-gradient(${stops.join(',')})` : 'conic-gradient(#e9eee8 0deg 360deg)';
  pie.setAttribute('aria-label', totalSpent ? `${range.label} spending total ${money(totalSpent)}. ${entries.map(x => `${x.category} ${money(x.amount)}`).join(', ')}.` : `No expenses for ${range.label}.`);
  const custom = document.querySelector('#customPeriod'); custom.hidden = breakdownPeriod !== 'custom';
  document.querySelector('#customPeriodStatus').textContent = range.error || (breakdownPeriod === 'custom' && range.start ? `${range.start} to ${range.end}` : '');
  document.querySelectorAll('.period-button').forEach(button => button.classList.toggle('active', button.dataset.period === breakdownPeriod));
  document.querySelector('#breakdownLegend').innerHTML = categories.map(category => { const amount = sums[category], pct = totalSpent ? Math.round(amount / totalSpent * 100) : 0; return `<button type="button" class="breakdown-category" data-breakdown-category="${escapeHtml(category)}" aria-label="${escapeHtml(category)}, ${money(amount)}, ${pct} percent. View transactions"><span class="category-swatch" style="--category-color:${breakdownColors[category]}"></span><span class="breakdown-category-name">${escapeHtml(category)}</span><strong>${money(amount)}</strong><span class="category-percent">${pct}%</span></button>`; }).join('');
}
function vendorKey(note) { return String(note || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/ł/g,'l').toLowerCase().replace(/\b(?:card payment|card transaction|debit card|purchase|payment|transaction|pos|revolut|online)\b/g,' ').replace(/\d+/g,' ').replace(/[^a-z]+/g,' ').trim().replace(/\s+/g,' '); }
function sameVendor(a,b) { const x=vendorKey(a), y=vendorKey(b); return Boolean(x && y && (x===y || (x.length>=4 && y.startsWith(`${x} `)) || (y.length>=4 && x.startsWith(`${y} `)))); }
function categoryTransactions() { const {expenses}=getBreakdownExpenses(); return expenses.filter(x => x.category === activeBreakdownCategory).sort((a,b)=>b.date.localeCompare(a.date)||(b.created||0)-(a.created||0)); }
function updateCategorySelection() { const visible=categoryTransactions(), count=visible.filter(x=>selectedCategoryTransactionIds.has(x.id)).length; document.querySelector('#categorySelectionCount').textContent=`${count} selected`; document.querySelector('#moveSelectedTransactions').disabled=!count; const all=document.querySelector('#selectAllCategoryTransactions'); all.checked=visible.length>0&&count===visible.length; all.indeterminate=count>0&&count<visible.length; }
function renderCategoryTransactions() {
  const rows=categoryTransactions(), totalAmount=rows.reduce((sum,x)=>sum+(Number(x.amount)||0),0);
  document.querySelector('#categoryDetailTitle').textContent=activeBreakdownCategory;
  document.querySelector('#categoryDetailSummary').textContent=`${rows.length} transaction${rows.length===1?'':'s'} · ${money(totalAmount)} in ${getBreakdownRange().label.toLowerCase()}`;
  document.querySelector('#categoryDetailTransactions').innerHTML=rows.length?rows.map(x=>`<label class="category-transaction"><input type="checkbox" data-category-transaction="${escapeHtml(x.id)}" ${selectedCategoryTransactionIds.has(x.id)?'checked':''}><span class="category-transaction-info"><strong>${escapeHtml(x.note||x.category)}</strong><small>${dateLabel(x.date)} · ${escapeHtml(x.date)} · ${escapeHtml(x.currency||state.currency)}</small></span><strong class="category-transaction-amount">${money(x.amount,x.currency||state.currency)}</strong></label>`).join(''):'<div class="category-empty">No transactions in this category for this period.</div>';
  updateCategorySelection();
}
function openCategoryTransactions(category) { activeBreakdownCategory=category; selectedCategoryTransactionIds.clear(); renderCategoryTransactions(); document.querySelector('#categoryDetailDialog').showModal(); }
function openMoveCategoryDialog() {
  moveTransactionIds=categoryTransactions().filter(x=>selectedCategoryTransactionIds.has(x.id)).map(x=>x.id);
  if(!moveTransactionIds.length)return;
  document.querySelector('#moveTargetCategory').innerHTML=categories.map(c=>`<option value="${escapeHtml(c)}" ${c===activeBreakdownCategory?'disabled':''}>${escapeHtml(c)}</option>`).join('');
  const selected=state.expenses.filter(x=>moveTransactionIds.includes(x.id)), keys=[...new Set(selected.map(x=>vendorKey(x.note)).filter(Boolean))], matches=keys.length?state.expenses.filter(x=>keys.some(key=>sameVendor(x.note,key))):[];
  const radio=document.querySelector('#moveVendorScope'); radio.disabled=!matches.length; radio.checked=false; document.querySelector('#moveCategoryForm input[name="moveScope"][value="selected"]').checked=true;
  document.querySelector('#moveVendorScopeText').textContent=matches.length?`All matching vendor transactions (${matches.length})`:'All vendor transactions (no vendor name available)';
  document.querySelector('#moveScopeHint').textContent=selected.length===1&&keys[0]?`Vendor: ${selected[0].note||'Unknown'} · ${matches.length} matching transaction${matches.length===1?'':'s'} across all dates.`:`${selected.length} selected · ${matches.length} matching transaction${matches.length===1?'':'s'} for their vendor${keys.length===1?'':'s'} across all dates.`;
  document.querySelector('#moveCategoryDialog').showModal();
}
function renderInsights(current, prev, ranked, isCurrent) {
  const box = document.querySelector('#insights'), cur = total(current), old = total(prev), items = [];
  if (!current.length) { box.innerHTML = '<div class="empty-insight"><span class="empty-icon">✦</span><div><strong>Your first insight is one expense away</strong><p>Add a few expenses to compare this month with last month.</p></div></div>'; return; }
  if (prev.length) { const diff = cur - old; if (Math.abs(diff) < 1) items.push(['≈', 'Spending is <strong>about even</strong> with last month.']); else items.push([diff < 0 ? '↓' : '↑', `You spent <strong>${money(Math.abs(diff))} ${diff < 0 ? 'less' : 'more'}</strong> than last month${old ? ` (${Math.round(Math.abs(diff / old * 100))}%)` : ''}.`]); }
  else items.push(['✦', `You’ve logged <strong>${money(cur)}</strong> so far${isCurrent ? ' this month' : ` in ${monthName(viewed)}`}. Add last month’s expenses to unlock a comparison.`]);
  if (ranked.length) { const [cat, amt] = ranked[0], last = prev.filter(x => x.category === cat).reduce((a, x) => a + Number(x.amount), 0); items.push(['◉', `<strong>${escapeHtml(cat)}</strong> is your largest category at ${money(amt)}${last ? ` (${amt > last ? money(amt - last) + ' above' : money(last - amt) + ' below'} last month)` : ''}.`]); }
  const potential = prev.length ? Math.max(0, old - cur) : 0;
  if (potential > 0) items.push(['↗', `If this lower spending pace continues, you could direct about <strong>${money(potential)}</strong> toward a goal this month. This is a simple estimate, not a budget.`]);
  else if (prev.length && cur > old) items.push(['!', 'Review the categories that rose this month to find a change that feels manageable.']);
  box.innerHTML = items.map(([ico, txt]) => `<div class="insight-item"><span class="insight-bullet">${ico}</span><p>${txt}</p></div>`).join('');
}
function renderExpenses(items) {
  const list = document.querySelector('#transactions'), empty = document.querySelector('#emptyTransactions');
  const allForCurrency = state.expenses.filter(x => (x.currency || state.currency) === state.currency);
  const source = showAllExpenses ? allForCurrency : items;
  const sorted = [...source].sort((a, b) => b.date.localeCompare(a.date) || (b.created || 0) - (a.created || 0));
  const viewAllButton = document.querySelector('#viewAllButton');
  viewAllButton.hidden = allForCurrency.length <= 6;
  viewAllButton.textContent = showAllExpenses ? 'Show recent' : 'View all';
  document.querySelector('#deleteAllExpensesButton').hidden = state.expenses.length === 0;
  empty.style.display = sorted.length ? 'none' : 'block';
  list.innerHTML = (showAllExpenses ? sorted : sorted.slice(0, 6)).map(x => `<div class="transaction-row" data-open-expense="${x.id}" role="button" tabindex="0" aria-label="Edit ${escapeHtml(x.note || x.category)}, ${money(Number(x.amount), x.currency || state.currency)}"><span class="transaction-icon">${icons[x.category] || '•'}</span><div class="transaction-details"><div class="transaction-title">${escapeHtml(x.note || x.category)}</div><div class="transaction-meta">${escapeHtml(x.category)} · ${dateLabel(x.date)}</div></div><div class="transaction-actions"><button class="tiny-action edit-expense" data-edit-expense="${x.id}" aria-label="Edit expense details">Edit details</button><button class="tiny-action" data-delete-expense="${x.id}" aria-label="Delete expense">Delete</button><span class="transaction-amount">−${money(Number(x.amount), x.currency || state.currency)}</span></div></div>`).join('');
  const categoryList = document.querySelector('#categoryList'); categoryList.replaceChildren(...[...new Set([...categories, ...state.expenses.map(x => x.category).filter(Boolean)])].map(value => { const option = document.createElement('option'); option.value = value; return option; }));
}
function monthDiff(a, b) { return (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth(); }
function renderGoals() {
  const list = document.querySelector('#goalsList'), empty = document.querySelector('#emptyGoals'); empty.style.display = state.goals.length ? 'none' : 'block';
  list.innerHTML = state.goals.map(g => { const code = g.currency || state.currency, target = Number(g.target), saved = Number(g.saved), remaining = Math.max(0, target - saved), goalDate = new Date(`${g.date}T12:00:00`), months = Math.max(1, monthDiff(new Date(), goalDate) + (goalDate.getDate() > new Date().getDate() ? 1 : 0)), perMonth = remaining / months, pct = Math.min(100, target ? saved / target * 100 : 0), type = g.type === 'investment' ? 'Investment plan' : g.type === 'purchase' ? 'Purchase goal' : 'Savings goal'; return `<div class="goal-item"><div class="goal-line"><div><span class="goal-name">${escapeHtml(g.name)}</span><span class="goal-type">${type} · due ${goalDate.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</span></div><div class="goal-tools"><button class="tiny-action" data-edit-goal="${g.id}">Edit</button><button class="tiny-action" data-delete-goal="${g.id}">×</button></div></div><div class="goal-progress"><span style="width:${pct}%"></span></div><div class="goal-stats"><span>${money(saved, code)} saved</span><span>${money(target, code)} target</span></div><div class="goal-pace ${goalDate < new Date() && remaining > 0 ? 'behind' : ''}">${remaining === 0 ? 'Goal reached 🎉' : `${money(perMonth, code)}/month needed · ${money(remaining, code)} to go`}</div></div>`; }).join('');
}

function setVaultMode(mode, message = '') {
  const creating = mode === 'create';
  document.querySelector('#vaultHeading').textContent = creating ? 'Create your private vault' : 'Unlock Pennywise';
  document.querySelector('#vaultMessage').textContent = message || (creating ? 'Choose a passphrase to encrypt your expenses on this device.' : 'Your expenses are encrypted on this device. Enter your passphrase to unlock them.');
  document.querySelector('#vaultConfirmWrap').hidden = !creating;
  document.querySelector('#vaultConfirm').required = creating;
  document.querySelector('#vaultSubmit').textContent = creating ? 'Create encrypted vault' : 'Unlock my data';
  document.querySelector('#vaultPassphrase').value = ''; document.querySelector('#vaultConfirm').value = ''; document.querySelector('#vaultError').textContent = '';
}
async function initVault() {
  const vault = storage.getItem(VAULT_KEY), legacy = storage.getItem(LEGACY_KEY);
  if (testRun) setVaultMode('create', 'This temporary test vault stays in this browser tab.');
  else if (vault) setVaultMode('unlock');
  else setVaultMode('create', legacy ? 'Create a passphrase to encrypt this device’s existing Pennywise data.' : undefined);
  document.querySelector('#vaultScreen').hidden = false;
  document.body.classList.add('locked');
  document.querySelector('#vaultPassphrase').focus();
}
function lockVault() {
  cryptoKey = null; state = emptyState(); pendingImports = [];
  if (unlockTimer) clearTimeout(unlockTimer);
  document.body.classList.add('locked');
  document.querySelector('#vaultScreen').hidden = false;
  setVaultMode('unlock');
}
function resetAutoLock() {
  if (!cryptoKey) return;
  clearTimeout(unlockTimer);
  unlockTimer = setTimeout(lockVault, 5 * 60 * 1000);
}
document.addEventListener('pointerdown', resetAutoLock, { passive: true });
document.addEventListener('keydown', resetAutoLock);
document.addEventListener('visibilitychange', () => { if (document.hidden && cryptoKey) { clearTimeout(unlockTimer); unlockTimer = setTimeout(lockVault, 30000); } else if (cryptoKey) resetAutoLock(); });
document.querySelector('#vaultForm').addEventListener('submit', async e => {
  e.preventDefault();
  const pass = document.querySelector('#vaultPassphrase').value, vault = storage.getItem(VAULT_KEY), err = document.querySelector('#vaultError');
  err.textContent = '';
  let needsMigration = false;
  try {
    if (vault) {
      const record = JSON.parse(vault), salt = unb64(record.salt), key = await deriveKey(pass, salt);
      const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(record.iv) }, key, unb64(record.ciphertext));
      const saved = JSON.parse(new TextDecoder().decode(plaintext)); state = normalizeState(saved); needsMigration = JSON.stringify(state) !== JSON.stringify(saved); cryptoKey = key;
    } else {
      if (pass.length < 8) throw new Error('Use a passphrase with at least 8 characters.');
      if (pass !== document.querySelector('#vaultConfirm').value) throw new Error('The passphrases do not match.');
      const salt = crypto.getRandomValues(new Uint8Array(16)), key = await deriveKey(pass, salt), legacy = storage.getItem(LEGACY_KEY);
      state = normalizeState(legacy ? JSON.parse(legacy) : emptyState()); cryptoKey = key;
      storage.setItem(VAULT_KEY, JSON.stringify(await encryptVault(state, key, salt)));
      storage.removeItem(LEGACY_KEY);
    }
    document.querySelector('#vaultPassphrase').value = ''; document.querySelector('#vaultConfirm').value = '';
    document.querySelector('#vaultScreen').hidden = true; document.body.classList.remove('locked'); render(); resetAutoLock(); if (needsMigration) await save();
  } catch (error) {
    err.textContent = error.message && error.message.startsWith('Use a passphrase') || error.message === 'The passphrases do not match.' ? error.message : 'Could not unlock this vault. Check the passphrase and try again.';
  }
});

function openExpense(item) {
  const form = document.querySelector('#expenseForm'); form.reset(); document.querySelector('#expenseId').value = item?.id || ''; document.querySelector('#expenseDialogTitle').textContent = item ? 'Edit expense details' : 'Add an expense'; document.querySelector('#expenseAmount').value = item?.amount || ''; document.querySelector('#expenseCategory').value = item?.category || 'Restaurant'; document.querySelector('#expenseDate').value = item?.date || new Date().toISOString().slice(0, 10); document.querySelector('#expenseNote').value = item?.note || ''; document.querySelector('#expenseCurrency').value = item?.currency || state.currency; document.querySelector('#expenseDialog').showModal(); setTimeout(() => { const amount = document.querySelector('#expenseAmount'); amount.focus(); amount.select?.(); }, 120);
}
function openGoal(item) {
  document.querySelector('#goalForm').reset(); document.querySelector('#goalId').value = item?.id || ''; document.querySelector('#goalDialogTitle').textContent = item ? 'Edit savings goal' : 'Create a savings goal'; document.querySelector('#goalName').value = item?.name || ''; document.querySelector('#goalType').value = item?.type || 'purchase'; document.querySelector('#goalTarget').value = item?.target || ''; document.querySelector('#goalSaved').value = item?.saved || '0'; document.querySelector('#goalCurrency').value = item?.currency || state.currency; const future = new Date(); future.setMonth(future.getMonth() + 6); document.querySelector('#goalDate').value = item?.date || future.toISOString().slice(0, 10); document.querySelector('#goalDialog').showModal();
}
document.querySelector('#expenseForm').addEventListener('submit', async e => { if (e.submitter?.value === 'cancel') { e.preventDefault(); document.querySelector('#expenseDialog').close('cancel'); return; } e.preventDefault(); const currency = document.querySelector('#expenseCurrency').value.trim().toUpperCase(); if (!isCurrencyCode(currency)) { alert('Enter a valid three-letter currency code.'); return; } const id = document.querySelector('#expenseId').value || crypto.randomUUID(), item = { id, amount: Number(document.querySelector('#expenseAmount').value), category: document.querySelector('#expenseCategory').value.trim() || 'Other', date: document.querySelector('#expenseDate').value, note: document.querySelector('#expenseNote').value.trim(), currency, created: Date.now() }; if (!state.currencies.includes(currency)) state.currencies.push(currency); state.currency = currency; const i = state.expenses.findIndex(x => x.id === id); if (i < 0) state.expenses.push(item); else state.expenses[i] = { ...state.expenses[i], ...item }; viewed = new Date(`${item.date}T12:00:00`); viewed = new Date(viewed.getFullYear(), viewed.getMonth(), 1); showAllExpenses = true; document.querySelector('#expenseDialog').close(); await save(); });
document.querySelector('#goalForm').addEventListener('submit', async e => { if (e.submitter?.value === 'cancel') { e.preventDefault(); document.querySelector('#goalDialog').close('cancel'); return; } e.preventDefault(); const currency = document.querySelector('#goalCurrency').value.trim().toUpperCase(); if (!isCurrencyCode(currency)) { alert('Enter a valid three-letter currency code.'); return; } if (!state.currencies.includes(currency)) state.currencies.push(currency); const id = document.querySelector('#goalId').value || crypto.randomUUID(), item = { id, name: document.querySelector('#goalName').value.trim(), type: document.querySelector('#goalType').value, target: Number(document.querySelector('#goalTarget').value), saved: Number(document.querySelector('#goalSaved').value || 0), date: document.querySelector('#goalDate').value, currency }; const i = state.goals.findIndex(x => x.id === id); if (i < 0) state.goals.push(item); else state.goals[i] = { ...state.goals[i], ...item }; document.querySelector('#goalDialog').close(); await save(); });
document.querySelector('#addExpenseTop').onclick = () => openExpense(); document.querySelector('#addFirstExpense').onclick = () => openExpense(); document.querySelector('#addGoalButton').onclick = () => openGoal(); document.querySelector('#createGoalEmpty').onclick = () => openGoal(); document.querySelector('#tipAction').onclick = () => openGoal();
document.querySelector('#viewAllButton').onclick = () => { showAllExpenses = !showAllExpenses; render(); };
document.querySelector('.breakdown-periods').addEventListener('click', e => {
  const button=e.target.closest('[data-period]'); if(!button)return; breakdownPeriod=button.dataset.period;
  if(breakdownPeriod==='custom'){const today=localDateIso(new Date()); if(!document.querySelector('#breakdownEnd').value)document.querySelector('#breakdownEnd').value=today; if(!document.querySelector('#breakdownStart').value)document.querySelector('#breakdownStart').value=localDateIso(dateMinusMonths(new Date(),1));}
  renderBreakdown();
});
document.querySelector('#breakdownStart').addEventListener('change',renderBreakdown); document.querySelector('#breakdownEnd').addEventListener('change',renderBreakdown);
document.querySelector('#breakdownLegend').addEventListener('click',e=>{const button=e.target.closest('[data-breakdown-category]');if(button)openCategoryTransactions(button.dataset.breakdownCategory);});
document.querySelector('#closeCategoryDetail').onclick=()=>document.querySelector('#categoryDetailDialog').close(); document.querySelector('#doneCategoryDetail').onclick=()=>document.querySelector('#categoryDetailDialog').close();
document.querySelector('#categoryDetailTransactions').addEventListener('change',e=>{const id=e.target.dataset.categoryTransaction;if(!id)return;if(e.target.checked)selectedCategoryTransactionIds.add(id);else selectedCategoryTransactionIds.delete(id);updateCategorySelection();});
document.querySelector('#selectAllCategoryTransactions').addEventListener('change',e=>{for(const item of categoryTransactions()){if(e.target.checked)selectedCategoryTransactionIds.add(item.id);else selectedCategoryTransactionIds.delete(item.id);}renderCategoryTransactions();});
document.querySelector('#moveSelectedTransactions').onclick=openMoveCategoryDialog;
document.querySelector('#moveCategoryForm').addEventListener('submit',async e=>{
  if(e.submitter?.value==='cancel'){e.preventDefault();document.querySelector('#moveCategoryDialog').close('cancel');return;}
  e.preventDefault();const target=document.querySelector('#moveTargetCategory').value;if(!categories.includes(target)||!moveTransactionIds.length)return;
  const selected=state.expenses.filter(x=>moveTransactionIds.includes(x.id)),useVendor=document.querySelector('#moveVendorScope').checked;
  const changed=useVendor?state.expenses.filter(x=>selected.some(chosen=>sameVendor(x.note,chosen.note))):selected;
  let count=0;for(const item of changed){if(item.category!==target){item.category=target;count++;}}
  selectedCategoryTransactionIds.clear();document.querySelector('#moveCategoryDialog').close();await save();renderCategoryTransactions();
  showToast(count?`Moved ${count} transaction${count===1?'':'s'} to ${target}.`:'Those transactions are already in that category.');
});
document.querySelector('#previousMonth').onclick = () => { viewed = new Date(viewed.getFullYear(), viewed.getMonth() - 1, 1); render(); }; document.querySelector('#nextMonth').onclick = () => { viewed = new Date(viewed.getFullYear(), viewed.getMonth() + 1, 1); render(); }; document.querySelector('#thisMonthButton').onclick = () => { const n = new Date(); viewed = new Date(n.getFullYear(), n.getMonth(), 1); render(); };
document.querySelector('#currency').onchange = async e => { const code = e.target.value.trim().toUpperCase(); if (!isCurrencyCode(code)) { alert('Enter a valid three-letter currency code, such as PLN, TRY, JPY, or CHF.'); e.target.value = state.currency; return; } state.currency = code; if (!state.currencies.includes(code)) state.currencies.push(code); await save(); };
document.querySelector('#settingsButton').onclick = () => document.querySelector('#settingsDialog').showModal(); document.querySelector('#lockButton').onclick = lockVault;
document.querySelector('#transactions').addEventListener('click', async e => { const row = e.target.closest('[data-open-expense]'), edit = e.target.dataset.editExpense, del = e.target.dataset.deleteExpense; if (del && confirm('Delete this expense?')) { state.expenses = state.expenses.filter(x => x.id !== del); await save(); } else if (edit || (row && !e.target.closest('button'))) openExpense(state.expenses.find(x => x.id === (edit || row.dataset.openExpense))); });
document.querySelector('#transactions').addEventListener('keydown', e => { const row = e.target.closest('[data-open-expense]'); if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openExpense(state.expenses.find(x => x.id === row.dataset.openExpense)); } });
document.querySelector('#deleteAllExpensesButton').addEventListener('click', async () => {
  const count = state.expenses.length;
  if (!count || !confirm(`Delete all ${count} expenses? Your savings goals will be kept.`)) return;
  state.expenses = []; showAllExpenses = false; await save();
  showToast(`Deleted ${count} expense${count === 1 ? '' : 's'}. Your savings goals are still here.`);
});
document.querySelector('#goalsList').addEventListener('click', async e => { const edit = e.target.dataset.editGoal, del = e.target.dataset.deleteGoal; if (edit) openGoal(state.goals.find(x => x.id === edit)); if (del && confirm('Delete this goal?')) { state.goals = state.goals.filter(x => x.id !== del); await save(); } });
document.querySelector('#exportData').onclick = () => { const encrypted = storage.getItem(VAULT_KEY); if (!encrypted) return; const blob = new Blob([encrypted], { type: 'application/json' }), a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'pennywise-encrypted-backup.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
document.querySelector('#resetData').onclick = async () => { if (confirm('Clear all expenses and savings goals saved on this device?')) { const currency = state.currency, currencies = state.currencies; state = { expenses: [], goals: [], currency, currencies }; await save(); } };
document.querySelector('#loadDemo').onclick = async () => { if (state.expenses.length && !confirm('Add sample expenses to the expenses already here?')) return; const now = new Date(), fmt = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, items = [['Restaurant',22,'Lunch',-1,2],['Transport',18,'Train pass',-1,5],['Shopping',64,'Household items',-1,9],['Groceries',36,'Lidl groceries',-1,13],['Utilities',92,'Utilities',-1,17],['Entertainment',48,'Movie night',-1,21],['Restaurant',28,'Coffee and lunch',0,2],['Transport',24,'Rideshare',0,4],['Shopping',115,'New shoes',0,6],['Groceries',41,'Groceries',0,8]]; items.forEach(([category, amount, note, offset, day]) => { const d = new Date(now.getFullYear(), now.getMonth() + offset, day); state.expenses.push({ id: crypto.randomUUID(), category, amount, note, date: fmt(d), currency: state.currency, created: Date.now() + Math.random() }); }); state.goals.push({ id: crypto.randomUUID(), name: 'Weekend getaway', type: 'purchase', target: 900, saved: 250, date: new Date(now.getFullYear(), now.getMonth() + 4, 15).toISOString().slice(0, 10), currency: state.currency }); await save(); };

function normalizeMonthToken(token) { return token.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\.$/, '').slice(0, 3); }
const monthNumbers = { jan:0, sty:0, oca:0, feb:1, lut:1, sub:1, mar:2, apr:3, kwi:3, nis:3, may:4, maj:4, jun:5, cze:5, haz:5, jul:6, lip:6, tem:6, aug:7, sie:7, agu:7, sep:8, wrz:8, eyl:8, oct:9, paz:9, eki:9, nov:10, lis:10, kas:10, dec:11, gru:11, ara:11 };
function makeStatementDate(year, month, day, raw) {
  const y = Number(year), m = Number(month), d = Number(day);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return { date: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, raw };
}
function extractDate(text, fallbackYear = new Date().getFullYear()) {
  let m = text.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (m) return makeStatementDate(m[1], m[2], m[3], m[0]);
  m = text.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]), year = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
    const day = a > 12 && b <= 12 ? a : b > 12 && a <= 12 ? b : a;
    const month = a > 12 && b <= 12 ? b : b > 12 && a <= 12 ? a : b;
    return makeStatementDate(year, month, day, m[0]);
  }
  m = text.match(/\b(\d{1,2})\s+([\p{L}.]+)[,\s]+(20\d{2})\b/u);
  if (m) { const month = monthNumbers[normalizeMonthToken(m[2])]; if (month !== undefined) return makeStatementDate(m[3], month + 1, m[1], m[0]); }
  m = text.match(/\b([\p{L}.]+)\s+(\d{1,2})(?:st|nd|rd|th)?[,]?\s+(20\d{2})\b/u);
  if (m) { const month = monthNumbers[normalizeMonthToken(m[1])]; if (month !== undefined) return makeStatementDate(m[3], month + 1, m[2], m[0]); }
  m = text.match(/\b(\d{1,2})\s+([\p{L}.]+)\b/u);
  if (m) { const month = monthNumbers[normalizeMonthToken(m[2])]; if (month !== undefined) return makeStatementDate(fallbackYear, month + 1, m[1], m[0]); }
  m = text.match(/\b([\p{L}.]+)\s+(\d{1,2})(?:st|nd|rd|th)?\b/u);
  if (m) { const month = monthNumbers[normalizeMonthToken(m[1])]; if (month !== undefined) return makeStatementDate(fallbackYear, month + 1, m[2], m[0]); }
  return null;
}
function parseAmount(raw) {
  const negative = /[-−]/.test(raw), cleaned = raw.replace(/[^\d.,]/g, '');
  const comma = cleaned.lastIndexOf(','), dot = cleaned.lastIndexOf('.');
  let normalized = cleaned;
  if (comma >= 0 && dot >= 0) { const decimal = comma > dot ? ',' : '.'; normalized = cleaned.replace(decimal === ',' ? /\./g : /,/g, '').replace(decimal, '.'); }
  else if (comma >= 0) normalized = cleaned.replace(/\./g, '').replace(',', '.');
  const value = Number(normalized); return Number.isFinite(value) ? { value: Math.abs(value), negative } : null;
}
function categoryFor(note, previousCategory = '') {
  const text = String(note || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (/\b(kfc|nowaczyk|yogoland)\b/.test(text)) return 'Restaurant';
  if (/\bkiosk\b/.test(text)) return 'Other';
  if (/\beko\b.*\bzak.{0,6}t?ek\b/.test(text) || /\b(lidl|biedronka|zabka|tesco|aldi|kaufland|carrefour|walmart|grocery|groceries|supermarket|greengrocer|warzywniak|sklep spozywczy|zakupy spozywcze)\b/.test(text)) return 'Groceries';
  if (/\b(banieczka|parking|parkowanie|uber|bolt|taxi|cab|train|rail|metro|bus|tram|pkp|fuel|petrol|gas station|paliwo|bilet|transport|rideshare)\b/.test(text)) return 'Transport';
  if (/\b(restaurant|restauracja|restauracje|cafe|coffee|kawiarnia|bistro|pizzeria|kebab|mcdonald|burger king|lunch|dinner|takeaway|take out|wolt|glovo|food delivery|bar mleczny)\b/.test(text)) return 'Restaurant';
  if (/\b(apteka|pharmacy|doctor|lekarz|klinika|clinic|health|medical|dentist|dentysta|szpital|hospital|zdrowie|apteczny)\b/.test(text)) return 'Health';
  if (/\b(hotel|airline|flight|booking|airbnb|wakacje|holiday|travel|lotnisko|airport|nocleg|wycieczka)\b/.test(text)) return 'Travel';
  if (/\b(electric|electricity|utility|utilities|internet|mobile|phone|energy|water|bill|czynsz|prad|gaz|woda|rachunek|rachunki|telekom|orange|play|t mobile)\b/.test(text)) return 'Utilities';
  if (/\b(cinema|movie|netflix|spotify|game|theatre|theater|concert|kino|rozrywka|koncert|muzeum|museum|bilet do kina)\b/.test(text)) return 'Entertainment';
  if (/\b(shop|store|amazon|allegro|clothing|fashion|shopping|odziez|ubrania|zakupy|drogeria|dm drogerie|rossmann|media markt|electronics|ikea)\b/.test(text)) return 'Shopping';
  if (/\b(service|services|usluga|serwis|repair|naprawa|salon|fryzjer|hairdresser|subscription|abonament|insurance|ubezpieczenie|bank fee|oplaty bankowe|rent|mortgage|housing|landlord|work|education|school|childcare|pets|tax|podatek|gift|donation)\b/.test(text)) return 'Services';
  const old = String(previousCategory || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/grocery/.test(old)) return 'Groceries';
  if (/transport|parking|public transport|car & fuel/.test(old)) return 'Transport';
  if (/food & dining|restaurant|coffee & snacks/.test(old)) return 'Restaurant';
  if (/shopping|clothing|household/.test(old)) return 'Shopping';
  if (/health|personal care/.test(old)) return 'Health';
  if (/travel/.test(old)) return 'Travel';
  if (/bill|utilit|phone|internet/.test(old)) return 'Utilities';
  if (/fun|entertain/.test(old)) return 'Entertainment';
  if (/housing|rent|mortgage|subscription|insurance|education|childcare|pet|tax|work|gift|donation/.test(old)) return 'Services';
  return 'Other';
}
function groupPdfLines(items) {
  const lines = [];
  for (const item of items.filter(x => x.str && x.str.trim())) {
    const x = item.transform?.[4] || 0, y = item.transform?.[5] || 0;
    let line = lines.find(row => Math.abs(row.y - y) < 2.8);
    if (!line) { line = { y, parts: [] }; lines.push(line); }
    line.parts.push({ x, str: item.str.trim() });
  }
  return lines.sort((a, b) => b.y - a.y).map(line => ({ y: line.y, items: line.parts.sort((a, b) => a.x - b.x), text: line.parts.sort((a, b) => a.x - b.x).map(x => x.str).join(' ') }));
}
function guessCurrency(text) {
  const codes = ['PLN','TRY','USD','EUR','GBP','CHF','CAD','AUD','JPY','SEK','NOK','DKK','CZK','HUF'];
  for (const code of codes) if (new RegExp(`\\b${code}\\b`, 'i').test(text)) return code;
  if (text.includes('zł') || text.toLowerCase().includes('zl')) return 'PLN';
  if (text.includes('₺')) return 'TRY'; if (text.includes('€')) return 'EUR'; if (text.includes('£')) return 'GBP';
  return state.currency;
}
async function readStatementPdf(file) {
  const buffer = await file.arrayBuffer(), bytes = new Uint8Array(buffer), task = pdfjsLib.getDocument({ data: bytes, isEvalSupported: false, useSystemFonts: true, useWorkerFetch: false });
  let documentPdf;
  try {
    documentPdf = await task.promise; const lines = [];
    for (let pageNum = 1; pageNum <= documentPdf.numPages; pageNum++) { const page = await documentPdf.getPage(pageNum), content = await page.getTextContent(); lines.push(...groupPdfLines(content.items)); page.cleanup(); }
    const fullText = lines.map(x => x.text).join('\n'), currency = guessCurrency(fullText), fallbackYear = Number(file.name.match(/20\d{2}/)?.[0] || fullText.match(/\b20\d{2}\b/)?.[0] || new Date().getFullYear()), blocks = [];
    for (const line of lines) { const date = extractDate(line.text, fallbackYear); if (date) blocks.push({ date, y: line.y, lines: [line.text] }); else if (blocks.length && blocks[blocks.length - 1].y - line.y < 28) blocks[blocks.length - 1].lines.push(line.text); }
    const candidates = [];
    for (const block of blocks) {
      const text = block.lines.join(' '), cleanDate = text.replace(block.date.raw, ' '), matches = [...cleanDate.matchAll(/[-−+]?\s*(?:\d{1,3}(?:[ .,\u00a0]\d{3})+|\d+)(?:[.,]\d{2})/g)];
      if (/\b(?:opening balance|closing balance|account balance|balance brought forward|statement summary|total spending|total spent|total out|total in)\b/i.test(text)) continue;
      if (!matches.length) continue;
      const rawAmount = matches[0][0], parsed = parseAmount(rawAmount); if (!parsed || parsed.value <= 0) continue;
      let note = cleanDate.replace(rawAmount, ' ').replace(/\b(?:PLN|TRY|USD|EUR|GBP|CHF|CAD|AUD|JPY|SEK|NOK|DKK|CZK|HUF|money out|money in|balance|completed|card payment)\b/gi, ' ').replace(/[€£$₺]/g, ' ').replace(/\s+/g, ' ').trim();
      if (note.length > 100) note = note.slice(0, 100);
      const likelyIncome = /\b(refund|salary|received|cashback|deposit|incoming|transfer in|interest)\b/i.test(note);
      candidates.push({ id: crypto.randomUUID(), date: block.date.date, amount: parsed.value, note: note || 'Statement transaction', category: categoryFor(note), included: !likelyIncome, needsReview: parsed.value >= 100000, currency, source: 'PDF statement' });
    }
    const unique = new Map(); for (const row of candidates) unique.set(`${row.date}|${row.amount}|${row.note.toLowerCase()}`, row);
    return { rows: [...unique.values()], currency, pageCount: documentPdf.numPages, text: fullText };
  } finally { try { await documentPdf?.destroy(); } catch {} try { await task.destroy(); } catch {} try { bytes.fill(0); } catch {} }
}
function renderImportRows() {
  const host = document.querySelector('#importRows');
  host.innerHTML = pendingImports.map((row, i) => `<div class="import-row"><input type="checkbox" data-import-check="${i}" ${row.included ? 'checked' : ''} aria-label="Include ${escapeHtml(row.note)}"><div class="import-row-main"><div class="import-row-title">${escapeHtml(row.note)}</div><div class="import-row-meta">${dateLabel(row.date)} · ${escapeHtml(row.date)}${row.duplicate ? ' · already in Pennywise' : ''}</div></div><div class="import-amount">${money(row.amount, document.querySelector('#importCurrency').value || row.currency)}</div><select data-import-category="${i}" aria-label="Category for ${escapeHtml(row.note)}">${categories.map(c => `<option ${c === row.category ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}</select></div>`).join('');
  document.querySelector('#importCount').textContent = `${pendingImports.length} transaction${pendingImports.length === 1 ? '' : 's'} found`;
  document.querySelector('#applyImport').disabled = !pendingImports.some(x => x.included && !x.duplicate && !x.needsReview);
}
document.querySelector('#importStatementButton').onclick = () => { pendingImports = []; document.querySelector('#statementFile').value = ''; document.querySelector('#statementStatus').textContent = 'Choose a PDF to read it on this device. The file is not uploaded or saved by Pennywise.'; document.querySelector('#statementTextDetails').hidden = true; document.querySelector('#statementTextPreview').value = ''; document.querySelector('#importPreview').hidden = true; document.querySelector('#applyImport').disabled = true; document.querySelector('#statementDialog').showModal(); };
async function readSelectedStatementFile(file) {
  const status = document.querySelector('#statementStatus');
  if (pdfReadInProgress) return;
  if (!file) { status.textContent = 'No file is attached. Choose a PDF, then tap Read selected PDF.'; document.querySelector('#importPreview').hidden = true; return; }
  const size = file.size < 1024 * 1024 ? `${Math.max(1, Math.round(file.size / 1024))} KB` : `${(file.size / (1024 * 1024)).toFixed(1)} MB`;
  document.querySelector('#importPreview').hidden = true; document.querySelector('#statementTextDetails').hidden = true; document.querySelector('#statementTextPreview').value = ''; document.querySelector('#applyImport').disabled = true; pendingImports = [];
  if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') { status.textContent = `Selected file: ${file.name} (${size}). This is not a PDF.`; return; }
  if (!file.size) { status.textContent = `Selected file: ${file.name}, but iPhone attached an empty file. Download it to Files first, then choose it again.`; return; }
  if (file.size > 30 * 1024 * 1024) { status.textContent = `Selected file: ${file.name} (${size}). This file is over the 30 MB on-device limit.`; return; }
  pdfReadInProgress = true; status.textContent = `Selected file: ${file.name} (${size}). Reading locally...`;
  try {
    const result = await readStatementPdf(file); pendingImports = result.rows;
    if (!pendingImports.length) {
      const hasText = Boolean(result.text?.trim()), details = document.querySelector('#statementTextDetails'), preview = document.querySelector('#statementTextPreview');
      details.hidden = !hasText; preview.value = hasText ? result.text.slice(0, 8000) : '';
      status.textContent = hasText ? `Opened ${file.name} (${result.pageCount} pages) and extracted text, but could not match transaction rows. Expand the local text preview below.` : `Opened ${file.name} (${result.pageCount} pages), but no selectable text was found. This may be a scanned PDF; OCR is not included.`;
      return;
    }
    for (const row of pendingImports) row.duplicate = state.expenses.some(x => x.date === row.date && Number(x.amount) === row.amount && (x.currency || state.currency) === result.currency && String(x.note || '').toLowerCase() === row.note.toLowerCase());
    const currency = result.currency, selected = pendingImports.filter(x => x.included && !x.duplicate && !x.needsReview), duplicates = pendingImports.filter(x => x.duplicate).length, likelyIncoming = pendingImports.filter(x => !x.included && !x.duplicate).length, held = pendingImports.filter(x => x.included && !x.duplicate && x.needsReview).length;
    if (selected.length) {
      for (const row of selected) state.expenses.push({ id: crypto.randomUUID(), amount: row.amount, category: row.category, date: row.date, note: row.note, currency, created: Date.now(), imported: true });
      if (!state.currencies.includes(currency)) state.currencies.push(currency); state.currency = currency;
      const newest = [...selected].sort((a, b) => b.date.localeCompare(a.date))[0]; viewed = new Date(`${newest.date}T12:00:00`); viewed = new Date(viewed.getFullYear(), viewed.getMonth(), 1); showAllExpenses = true;
    }
    const count = selected.length; pendingImports = []; document.querySelector('#statementDialog').close();
    if (count) { await save(); showToast(`Imported ${count} expense${count === 1 ? '' : 's'} from ${file.name}. Skipped ${duplicates} duplicate${duplicates === 1 ? '' : 's'}, ${likelyIncoming} likely incoming, and held ${held} unusually large amount${held === 1 ? '' : 's'} for manual checking.`); }
    else showToast(`No new expenses from ${file.name}. Skipped ${duplicates} duplicates and ${likelyIncoming} likely incoming; held ${held} unusually large amount${held === 1 ? '' : 's'} for manual checking.`);
  } catch (error) { console.error(error); status.textContent = `Selected file: ${file.name} (${size}), but could not read this PDF. It was not uploaded. Try downloading the statement to Files and selecting it again.`; }
  finally { pdfReadInProgress = false; }
}
function showToast(message) { const toast = document.querySelector('#toast'); toast.textContent = message; toast.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toast.hidden = true; }, 7000); }
document.querySelector('#statementDialog').addEventListener('close', () => { document.querySelector('#statementFile').value = ''; document.querySelector('#statementTextPreview').value = ''; document.querySelector('#statementTextDetails').hidden = true; });
document.querySelector('#statementFile').addEventListener('change', e => { readSelectedStatementFile(e.target.files?.[0]); });
document.querySelector('#readStatementButton').addEventListener('click', () => { readSelectedStatementFile(document.querySelector('#statementFile').files?.[0]); });
document.querySelector('#importRows').addEventListener('change', e => {
  const check = e.target.dataset.importCheck, cat = e.target.dataset.importCategory;
  if (check !== undefined) pendingImports[Number(check)].included = e.target.checked;
  if (cat !== undefined) pendingImports[Number(cat)].category = e.target.value;
  document.querySelector('#applyImport').disabled = !pendingImports.some(x => x.included && !x.duplicate && !x.needsReview);
});
document.querySelector('#importCurrency').addEventListener('change', e => { const code = e.target.value.trim().toUpperCase(); if (!isCurrencyCode(code)) { alert('Enter a valid three-letter currency code.'); e.target.value = pendingImports[0]?.currency || state.currency; return; } e.target.value = code; renderImportRows(); });


document.querySelector('#settingsDialog .modal-copy').textContent = 'Expense records are encrypted with your passphrase and saved in this browser on this device. Nothing is synced to Pennywise servers. Lock the app when you are done.';
document.querySelector('#exportData').textContent = 'Download encrypted backup';
initVault();
