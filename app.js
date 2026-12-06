import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut }
  from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, onSnapshot, setDoc, deleteDoc, writeBatch, runTransaction }
  from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

const CATS = {
  capcut_buddy_win: { label: "CAPCUT BUDDY WIN", color: "var(--c1)", amount: true },
  buddy_not_win:    { label: "BUDDY NOT WIN",    color: "var(--c2)", amount: true },
  apply_need:       { label: "APPLY NEED",       color: "var(--c4)", amount: false }
};
const KEYS = Object.keys(CATS);
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const usd = n => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n || 0);
const toast = m => { const t = $("#toast"); t.textContent = m; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 2600); };

let app, auth, db, user = null, records = [], people = [], unsub = null, unsubP = null, view = "home", signup = false;

if (firebaseConfig.apiKey.startsWith("PASTE")) {
  document.body.innerHTML = '<div class="auth"><h1>Setup needed</h1><p>Open <b>firebase-config.js</b> and paste your own Firebase web app config, then reload.</p></div>';
} else {
  app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  onAuthStateChanged(auth, u => {
    user = u;
    if (unsub) { unsub(); unsub = null; }
    records = []; people = [];
    if (unsubP) { unsubP(); unsubP = null; }
    if (u) {
      unsubP = onSnapshot(collection(db, "users", u.uid, "people"), snap => { people = snap.docs.map(d => d.data()); render(); }, e => toast("Sync error: " + e.code));
      unsub = onSnapshot(collection(db, "users", u.uid, "accounts"), snap => {
        records = snap.docs.map(d => d.data()).filter(r => CATS[r.category]);
        render();
      }, e => toast("Sync error: " + e.code));
    }
    render();
  });
}

const col = () => collection(db, "users", user.uid, "accounts");
const sorted = list => [...list].sort((a, b) => b.updatedAt - a.updatedAt);

function render() {
  const el = $("#app");
  if (!user) return renderAuth(el);
  if (view === "home") return renderHome(el);
  if (view === "settings") return renderSettings(el);
  if (view === "people") return renderPeople(el);
  renderList(el);
}

function renderAuth(el) {
  el.innerHTML = `<div class="auth"><h1>N M Creator Account</h1><p>${signup ? "Create your app login" : "Log in to your app account"}</p>
  <label>App email</label><input id="em" type="email" autocomplete="email">
  <label>App password (min 6 characters)</label><input id="pw" type="password" autocomplete="${signup ? "new-password" : "current-password"}">
  <div class="err" id="err"></div>
  <button class="btn" id="go">${signup ? "Sign Up" : "Login"}</button>
  <button class="link" id="sw">${signup ? "Already have an account? Login" : "New here? Sign Up"}</button>
  <p style="font-size:.8rem;margin-top:14px">This login is only for this app. Never enter passwords of the Gmail accounts you track.</p></div>`;
  $("#sw").onclick = () => { signup = !signup; renderAuth(el); };
  $("#go").onclick = async () => {
    const e = $("#em").value.trim(), p = $("#pw").value;
    $("#err").textContent = "";
    try { signup ? await createUserWithEmailAndPassword(auth, e, p) : await signInWithEmailAndPassword(auth, e, p); }
    catch (x) { $("#err").textContent = ({ "auth/invalid-credential": "Wrong email or password.", "auth/email-already-in-use": "That email already has an account. Use Login.", "auth/weak-password": "Password must be at least 6 characters.", "auth/invalid-email": "Enter a valid email.", "auth/network-request-failed": "No internet connection." })[x.code] || x.message; }
  };
}

const USD_TO_BDT = 110; // fixed rate, intentionally not configurable
const bdt = n => "BDT ৳" + new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
const monthLabel = k => { const [y, m] = k.split("-"); return new Date(+y, +m - 1, 1).toLocaleString("en-US", { month: "short" }) + " " + y.slice(2); };

function renderHome(el) {
  const total = records.filter(r => CATS[r.category]?.amount).reduce((s, r) => s + (Number(r.dollarAmount) || 0), 0);
  const cnt = k => records.filter(r => r.category === k).length;
  el.innerHTML = `<div class="wrap"><div class="top"><h1>N M Creator Account</h1><button class="icon-btn" id="st" aria-label="Settings">⚙</button></div>
  <div class="total"><small>Total dollar amount</small><div class="big">${usd(total)}</div><div class="bdt">${bdt(r2(total * USD_TO_BDT))}</div><div class="n">${records.length} total accounts</div></div>
  <div class="grid">${KEYS.map(k => `<button class="cat${k === "apply_need" ? " wide" : ""}" style="--cc:${CATS[k].color}" data-k="${k}"><b>${CATS[k].label}</b><span class="cnt">${cnt(k)}</span></button>`).join("")}
  <button class="cat wide" style="--cc:var(--c3)" data-k="people"><b>PEOPLE'S DOLLAR BALANCE</b><span class="sub">Current ${usd(sumP("currentBalance"))} · Lifetime ${usd(sumP("lifetimeTotal"))}</span></button></div>
  ${analyticsHtml(total)}</div>`;
  $("#st").onclick = () => { view = "settings"; render(); };
  el.querySelectorAll(".cat").forEach(b => b.onclick = () => { view = b.dataset.k; render(); });
}

function analyticsHtml(total) {
  // A. Category-wise dollars (doughnut)
  const parts = ["capcut_buddy_win", "buddy_not_win"].map(k => ({ label: CATS[k].label, color: CATS[k].color, v: r2(records.filter(r => r.category === k).reduce((s, r) => s + (Number(r.dollarAmount) || 0), 0)) }));
  const sum = parts.reduce((t, p) => t + p.v, 0);
  let off = 0;
  const arcs = sum > 0 ? parts.filter(p => p.v > 0).map(p => {
    const pct = p.v / sum * 100;
    const c = `<circle cx="21" cy="21" r="15.9155" fill="none" stroke="${p.color}" stroke-width="6" stroke-dasharray="${pct} ${100 - pct}" stroke-dashoffset="${25 - off}"/>`;
    off += pct; return c;
  }).join("") : "";
  const donut = `<svg viewBox="0 0 42 42" class="donut" role="img" aria-label="Dollar amount by category"><circle cx="21" cy="21" r="15.9155" fill="none" stroke="var(--line)" stroke-width="6"/>${arcs}<text x="21" y="22.2" text-anchor="middle" fill="currentColor" font-size="3.4" font-weight="700">${usd(sum)}</text></svg>`;
  const legend = parts.map(p => `<div class="lg"><i style="background:${p.color}"></i><span>${p.label}</span><b>${usd(p.v)}</b></div>`).join("");

  // B. Monthly income (by the date each account record was added)
  const by = {};
  records.filter(r => CATS[r.category]?.amount && r.createdAt).forEach(r => {
    const d = new Date(r.createdAt), k = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
    by[k] = r2((by[k] || 0) + (Number(r.dollarAmount) || 0));
  });
  const ks = Object.keys(by).sort();
  let months = [];
  if (ks.length) {
    let [y, m] = ks[0].split("-").map(Number); const [ey, em] = ks[ks.length - 1].split("-").map(Number);
    while (y < ey || (y === ey && m <= em)) { const k = y + "-" + String(m).padStart(2, "0"); months.push([k, by[k] || 0]); if (++m > 12) { m = 1; y++; } }
    months = months.slice(-12);
  }
  const max = Math.max(0, ...months.map(x => x[1]));
  const bars = months.map(([k, v]) => `<div class="bc"><span class="bv">${usd(v)}</span><div class="bt"><div class="bb" style="height:${max && v > 0 ? Math.max(v / max * 100, 3) : 0}%"></div></div><span class="bl">${monthLabel(k)}</span></div>`).join("");

  return `<div class="an"><h2>Income Analytics</h2>
  <div class="panel"><h3>Category-wise Dollar Chart</h3>${sum > 0 ? `<div class="dn">${donut}<div class="legend">${legend}</div></div>` : `<div class="empty">No dollar data yet.</div>`}</div>
  <div class="panel"><h3>Monthly Income Chart</h3>${months.length ? `<div class="bars">${bars}</div><div class="sync">Grouped by the month each account was added (last 12 months).</div>` : `<div class="empty">No dollar data yet.</div>`}</div>
  <div class="panel"><h3>Dollar to BDT Summary</h3><div class="sumbox"><div><small>Total Dollar</small><b>${usd(total)}</b></div><div><small>BDT Equivalent (1 USD = ${USD_TO_BDT} BDT)</small><b>${bdt(r2(total * USD_TO_BDT))}</b></div></div></div></div>`;
}

function renderList(el) {
  if (!CATS[view]) { view = "home"; return render(); }
  const list = sorted(records.filter(r => r.category === view));
  el.innerHTML = `<div class="wrap"><div class="top"><button class="icon-btn" id="bk" aria-label="Back">←</button><h1>${CATS[view].label}</h1></div>
  <div id="items">${list.length ? list.map(rowHtml).join("") : `<div class="empty">No accounts yet. Tap Add account.</div>`}</div>
  <button class="fab" id="add">+ Add account</button></div>`;
  $("#bk").onclick = () => { view = "home"; render(); };
  $("#add").onclick = () => openForm(null, view);
  el.querySelectorAll("[data-e]").forEach(b => b.onclick = () => openForm(records.find(r => r.id === b.dataset.e)));
  el.querySelectorAll("[data-d]").forEach(b => b.onclick = () => confirmDelete(b.dataset.d));
}

function rowHtml(r) {
  const c = CATS[r.category];
  return `<div class="row" style="--cc:${c.color}"><div class="main"><div class="nm">${esc(r.accountName)}</div>
  <div class="meta">Device: ${esc(r.deviceName)}</div></div>
  ${c.amount ? `<div class="amt">${usd(r.dollarAmount)}</div>` : ""}
  <div class="acts"><button class="sm" data-e="${esc(r.id)}">Edit</button><button class="sm del" data-d="${esc(r.id)}">Delete</button></div></div>`;
}

function openForm(rec, cat) {
  const category = rec ? rec.category : cat;
  const dlg = $("#dlg");
  dlg.innerHTML = `<h2>${rec ? "Edit" : "Add"} account</h2>
  <label>Account/Gmail Name</label><input type="text" id="f_n" maxlength="200" value="${esc(rec?.accountName)}">
  ${CATS[category].amount ? `<label>Dollar Amount</label><input type="number" id="f_a" inputmode="decimal" step="0.01" min="0" value="${rec ? esc(rec.dollarAmount) : ""}">` : ""}
  <label>Device Name</label><input type="text" id="f_d" maxlength="100" value="${esc(rec?.deviceName)}">
  <div class="err" id="f_e"></div>
  <div class="btns"><button class="btn ghost" id="f_c">Cancel</button><button class="btn" id="f_s">Save</button></div>`;
  dlg.showModal();
  $("#f_c").onclick = () => dlg.close();
  $("#f_s").onclick = async () => {
    const name = $("#f_n").value.trim(), dev = $("#f_d").value.trim();
    let amt = null;
    if (CATS[category].amount) { amt = parseFloat($("#f_a").value); if (!isFinite(amt) || amt < 0) return $("#f_e").textContent = "Enter a dollar amount (0 or more)."; }
    if (!name || !dev) return $("#f_e").textContent = "Account name and device name are required.";
    const now = Date.now(), id = rec?.id || crypto.randomUUID();
    const data = { id, userId: user.uid, category, accountName: name, dollarAmount: amt, deviceName: dev, createdAt: rec?.createdAt || now, updatedAt: now };
    dlg.close();
    try { await setDoc(doc(col(), id), data); toast(rec ? "Account updated" : "Account added"); }
    catch (e) { toast("Save failed: " + e.code); }
  };
}

function confirmDelete(id) {
  const dlg = $("#dlg");
  dlg.innerHTML = `<h2>Are you sure you want to delete this account?</h2><div class="btns"><button class="btn ghost" id="d_c">Cancel</button><button class="btn danger" id="d_d">Delete</button></div>`;
  dlg.showModal();
  $("#d_c").onclick = () => dlg.close();
  $("#d_d").onclick = async () => { dlg.close(); try { await deleteDoc(doc(col(), id)); toast("Account deleted"); } catch (e) { toast("Delete failed: " + e.code); } };
}

function renderSettings(el) {
  el.innerHTML = `<div class="wrap set"><div class="top"><button class="icon-btn" id="bk" aria-label="Back">←</button><h1>Settings</h1></div>
  <p class="sync">Signed in as ${esc(user.email)}. Data syncs live between all phones using this login.</p>
  <button class="btn" id="bu">Backup Data (JSON)</button>
  <button class="btn ghost" id="ej">Export Data (JSON)</button>
  <button class="btn ghost" id="ec">Export Data (CSV)</button>
  <button class="btn ghost" id="rs">Restore Data</button>
  <input type="file" id="file" accept="application/json,.json" hidden>
  <button class="btn danger" id="lo">Logout</button></div>`;
  $("#bk").onclick = () => { view = "home"; render(); };
  $("#bu").onclick = () => download(`nm-backup-${stamp()}.json`, jsonOut(), "application/json");
  $("#ej").onclick = () => download(`nm-export-${stamp()}.json`, jsonOut(), "application/json");
  $("#ec").onclick = () => download(`nm-export-${stamp()}.csv`, csvOut(), "text/csv");
  $("#rs").onclick = () => $("#file").click();
  $("#file").onchange = e => e.target.files[0] && readRestore(e.target.files[0]);
  $("#lo").onclick = async () => { view = "home"; await signOut(auth); };
}

const stamp = () => new Date().toISOString().slice(0, 10);
const clean = r => ({ id: r.id, userId: r.userId, category: r.category, accountName: r.accountName, dollarAmount: r.dollarAmount ?? null, deviceName: r.deviceName, createdAt: r.createdAt, updatedAt: r.updatedAt });
const jsonOut = () => JSON.stringify({ app: "N M Creator Account", version: 1, exportedAt: new Date().toISOString(), records: sorted(records).map(clean), people: peopleList().filter(p => p.exists !== false).map(cleanP) }, null, 2);
const csvCell = v => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
const csvOut = () => ["id,category,accountName,dollarAmount,deviceName,createdAt,updatedAt"].concat(sorted(records).map(r =>
  [r.id, CATS[r.category].label, r.accountName, r.dollarAmount ?? "", r.deviceName, new Date(r.createdAt).toISOString(), new Date(r.updatedAt).toISOString()].map(csvCell).join(","))).join("\n");
function download(name, text, type) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); toast("File saved to Downloads");
}

async function readRestore(file) {
  try {
    const data = JSON.parse(await file.text());
    const list = Array.isArray(data) ? data : data.records;
    if (!Array.isArray(list)) throw new Error("bad");
    const pvalid = [];
    for (const r of (Array.isArray(data.people) ? data.people : [])) {
      if (!r || !PIDS.includes(r.id)) continue;
      const nm = String(r.name || "").trim().slice(0, 100), cb = r2(r.currentBalance), lt = r2(r.lifetimeTotal);
      if (!nm || cb < 0 || lt < 0 || !isFinite(cb) || !isFinite(lt)) continue;
      const now = Date.now();
      pvalid.push({ id: r.id, userId: user.uid, name: nm, currentBalance: cb, lifetimeTotal: lt, createdAt: Number(r.createdAt) || now, updatedAt: Number(r.updatedAt) || now });
    }
    const pHave = new Map(people.map(p => [p.id, p]));
    const pWrite = pvalid.filter(p => !pHave.has(p.id) || pHave.get(p.id).updatedAt < p.updatedAt);
    const valid = [];
    for (const r of list) {
      if (!r || typeof r.id !== "string" || !r.id || r.id.includes("/") || !KEYS.includes(r.category)) continue;
      const name = String(r.accountName || "").trim().slice(0, 200), dev = String(r.deviceName || "").trim().slice(0, 100);
      if (!name || !dev) continue;
      let amt = null;
      if (CATS[r.category].amount) { amt = Number(r.dollarAmount); if (!isFinite(amt) || amt < 0) continue; }
      const now = Date.now();
      valid.push({ id: r.id, userId: user.uid, category: r.category, accountName: name, dollarAmount: amt, deviceName: dev, createdAt: Number(r.createdAt) || now, updatedAt: Number(r.updatedAt) || now });
    }
    const have = new Map(records.map(r => [r.id, r]));
    const toWrite = valid.filter(r => !have.has(r.id) || have.get(r.id).updatedAt < r.updatedAt);
    const added = toWrite.filter(r => !have.has(r.id)).length, updated = toWrite.length - added;
    const dlg = $("#dlg");
    dlg.innerHTML = `<h2>Restore data?</h2><p>${valid.length} valid records found.<br>${added} will be added, ${updated} will be updated (backup is newer), ${valid.length - toWrite.length} skipped.<br>${pvalid.length ? `People balances: ${pWrite.length} will be written (only where the backup is newer).<br>` : ""}<b>Nothing will be deleted.</b></p>
    <div class="btns"><button class="btn ghost" id="r_c">Cancel</button><button class="btn" id="r_o">Restore</button></div>`;
    dlg.showModal();
    $("#r_c").onclick = () => dlg.close();
    $("#r_o").onclick = async () => {
      dlg.close();
      try {
        for (let i = 0; i < toWrite.length; i += 400) {
          const b = writeBatch(db); toWrite.slice(i, i + 400).forEach(r => b.set(doc(col(), r.id), r)); await b.commit();
        }
        if (pWrite.length) { const b = writeBatch(db); pWrite.forEach(p => b.set(doc(db, "users", user.uid, "people", p.id), p)); await b.commit(); }
        toast(`Restored: ${added} added, ${updated} updated`);
      } catch (e) { toast("Restore failed: " + e.code); }
    };
  } catch { toast("That file is not a valid backup."); }
  $("#file").value = "";
}

// ---------- People's Dollar Balance ----------
const PIDS = ["p1", "p2", "p3"];
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const cleanP = p => ({ id: p.id, userId: p.userId, name: p.name, currentBalance: p.currentBalance, lifetimeTotal: p.lifetimeTotal, createdAt: p.createdAt, updatedAt: p.updatedAt });
const peopleList = () => PIDS.map((id, i) => people.find(p => p.id === id) || { id, name: "Person " + (i + 1), currentBalance: 0, lifetimeTotal: 0, exists: false });
const sumP = k => r2(peopleList().reduce((t, p) => t + (Number(p[k]) || 0), 0));

// Runs inside a Firestore transaction so two phones never overwrite each other, and so an offline/failed save throws instead of looking successful.
async function savePerson(id, mutate) {
  const ref = doc(db, "users", user.uid, "people", id);
  await runTransaction(db, async tx => {
    const snap = await tx.get(ref), now = Date.now();
    const base = snap.exists() ? snap.data() : { id, userId: user.uid, name: "Person " + (PIDS.indexOf(id) + 1), currentBalance: 0, lifetimeTotal: 0, createdAt: now };
    tx.set(ref, { ...base, ...mutate(base), id, userId: user.uid, updatedAt: now });
  });
}

function renderPeople(el) {
  const list = peopleList();
  el.innerHTML = `<div class="wrap"><div class="top"><button class="icon-btn" id="bk" aria-label="Back">←</button><h1>PEOPLE'S DOLLAR BALANCE</h1></div>
  <div class="total"><small>Total Current Balance</small><div class="big">${usd(sumP("currentBalance"))}</div>
  <small>Total Lifetime Received</small><div class="big" style="font-size:1.8rem;color:var(--c3)">${usd(sumP("lifetimeTotal"))}</div></div>
  ${list.map(p => `<div class="row" style="--cc:var(--c3);display:block"><div class="nm" style="font-size:1.1rem;margin-bottom:8px">${esc(p.name)}</div>
  <div class="meta">Current Balance</div><div class="amt" style="font-size:1.4rem">${usd(p.currentBalance)}</div>
  <div class="meta" style="margin-top:8px">Lifetime Total Received</div><div class="amt" style="color:var(--c3)">${usd(p.lifetimeTotal)}</div>
  <div class="btns"><button class="btn" data-add="${p.id}">Add Dollar</button><button class="btn ghost" data-pe="${p.id}">Edit</button></div></div>`).join("")}</div>`;
  $("#bk").onclick = () => { view = "home"; render(); };
  el.querySelectorAll("[data-add]").forEach(b => b.onclick = () => addDollar(b.dataset.add));
  el.querySelectorAll("[data-pe]").forEach(b => b.onclick = () => editPerson(b.dataset.pe));
}

function addDollar(id) {
  const p = peopleList().find(x => x.id === id), dlg = $("#dlg");
  dlg.innerHTML = `<h2>Add Dollar — ${esc(p.name)}</h2><p class="sync">Adds to both Current Balance and Lifetime Total Received.</p>
  <label>Amount (USD)</label><input type="number" id="a_v" inputmode="decimal" step="0.01" min="0.01">
  <div class="err" id="a_e"></div><div class="btns"><button class="btn ghost" id="a_c">Cancel</button><button class="btn" id="a_s">Add</button></div>`;
  dlg.showModal();
  $("#a_c").onclick = () => dlg.close();
  $("#a_s").onclick = async () => {
    const a = r2(parseFloat($("#a_v").value));
    if (!isFinite(a) || a <= 0) return $("#a_e").textContent = "Enter an amount greater than 0.";
    $("#a_s").disabled = true;
    try { await savePerson(id, b => ({ currentBalance: r2(b.currentBalance + a), lifetimeTotal: r2(b.lifetimeTotal + a) })); dlg.close(); toast("Dollar added"); }
    catch (e) { $("#a_s").disabled = false; $("#a_e").textContent = "Not saved: " + (e.code || e.message) + ". Check your connection and try again."; }
  };
}

function editPerson(id) {
  const p = peopleList().find(x => x.id === id), dlg = $("#dlg");
  dlg.innerHTML = `<h2>Edit — ${esc(p.name)}</h2>
  <label>Name</label><input type="text" id="e_n" maxlength="100" value="${esc(p.name)}">
  <label>Current Balance (USD)</label><input type="number" id="e_c" inputmode="decimal" step="0.01" min="0" value="${p.currentBalance}">
  <label>Lifetime Total Received (USD)</label><input type="number" id="e_l" inputmode="decimal" step="0.01" min="0" value="${p.lifetimeTotal}">
  <div class="err" id="e_e"></div><div class="btns"><button class="btn ghost" id="e_x">Cancel</button><button class="btn" id="e_s">Save</button></div>`;
  dlg.showModal();
  $("#e_x").onclick = () => dlg.close();
  $("#e_s").onclick = async () => {
    const nm = $("#e_n").value.trim(), cb = r2(parseFloat($("#e_c").value)), lt = r2(parseFloat($("#e_l").value));
    if (!nm) return $("#e_e").textContent = "Name is required.";
    if (!isFinite(cb) || cb < 0 || !isFinite(lt) || lt < 0) return $("#e_e").textContent = "Enter valid amounts (0 or more).";
    $("#e_s").disabled = true;
    try {
      // Only fields you actually changed are written, so editing one never touches the other.
      await savePerson(id, () => { const o = {}; if (nm !== p.name) o.name = nm; if (cb !== r2(p.currentBalance)) o.currentBalance = cb; if (lt !== r2(p.lifetimeTotal)) o.lifetimeTotal = lt; return o; });
      dlg.close(); toast("Saved");
    } catch (e) { $("#e_s").disabled = false; $("#e_e").textContent = "Not saved: " + (e.code || e.message) + ". Check your connection and try again."; }
  };
}
