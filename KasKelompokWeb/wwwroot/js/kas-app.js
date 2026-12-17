/*
 * KasKelompok — tampilan (UI) halaman utama.
 * Porting 1:1 dari versi React (Google AI Studio) ke JavaScript biasa.
 *
 * Aturan main:
 *  - Semua data & perhitungan datang dari API C# (/api/kas/...). File ini hanya MENAMPILKAN.
 *  - Aksi Bendahara mengirim header "X-Bendahara-Pin" (dicek di KasController).
 */
(function () {
    'use strict';

    // =====================================================================
    // Konstanta & state
    // =====================================================================
    const ICONS = window.KAS_ICONS || {};
    const API = '/api/kas';
    const PIN_KEY = 'kaskelompok_pin';
    const NAV = [
        { id: 'ringkasan', label: 'Ringkasan' },
        { id: 'patungan', label: 'Tagihan' },
        { id: 'utang', label: 'Sederhana Utang' },
        { id: 'laporan', label: 'Laporan & Anggota' },
    ];
    const WEIGHTS = [0.5, 1, 1.5, 2];
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const state = {
        data: null,
        role: 'anggota',
        pin: null,
        section: 'ringkasan',
        laporanTab: 'ekspor',
        selectedMemberId: null,
        bills: { category: 'Semua', search: '', expandedId: null, memberSearch: {} },
        report: { category: 'Semua', text: '', feedback: '' },
        settingsMsg: { text: '', error: false },
        memberError: '',
    };

    const billForm = {
        editing: null,
        mode: 'equal',
        selected: [],
        weights: {},
        preview: null,
        seq: 0,
        timer: null,
    };

    // =====================================================================
    // Helper umum
    // =====================================================================
    const $ = (sel, root = document) => root.querySelector(sel);
    const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

    function esc(v) {
        return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function icon(name, cls = '', attrs = '') {
        return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-${name} ${cls}" aria-hidden="true" ${attrs}>${ICONS[name] || ''}</svg>`;
    }

    // <i data-icon="x" class="w-4 h-4"> di Razor -> SVG lucide
    function hydrateIcons(root = document) {
        $$('i[data-icon]', root).forEach((el) => {
            const extra = Array.from(el.attributes)
                .filter((a) => a.name !== 'data-icon' && a.name !== 'class')
                .map((a) => `${a.name}="${esc(a.value)}"`)
                .join(' ');
            el.outerHTML = icon(el.dataset.icon, el.className, extra);
        });
    }

    function setClasses(el, on, onCls, offCls) {
        if (!el) return;
        onCls.split(' ').filter(Boolean).forEach((c) => el.classList.toggle(c, on));
        offCls.split(' ').filter(Boolean).forEach((c) => el.classList.toggle(c, !on));
    }

    function rupiah(n) {
        const v = Math.round(Number.isFinite(+n) ? +n : 0);
        const sign = v < 0 ? '-' : '';
        return `${sign}Rp ${Math.abs(v).toLocaleString('id-ID')}`;
    }

    function parseTanggal(s) {
        if (!s) return null;
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
        if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
        const d = new Date(s);
        return Number.isNaN(d.getTime()) ? null : d;
    }

    function tanggalIndo(s) {
        const d = parseTanggal(s);
        if (!d) return s || '-';
        return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
    }

    function waktuIndo(s) {
        const d = parseTanggal(s);
        if (!d) return s;
        return d.toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
    }

    function hariIni() {
        const d = new Date();
        const p = (x) => String(x).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }

    function siswaMap() {
        return new Map((state.data?.siswaList || []).map((s) => [s.id, s]));
    }

    async function copyText(text) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch {
            // Cadangan untuk browser yang menolak clipboard API (misal akses lewat IP LAN tanpa HTTPS)
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            let ok = false;
            try { ok = document.execCommand('copy'); } catch { ok = false; }
            document.body.removeChild(ta);
            return ok;
        }
    }

    function downloadBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    let toastTimer = null;
    function toast(msg) {
        const el = $('#kas-toast');
        if (!el) return;
        el.textContent = msg;
        el.dataset.state = 'open';
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { el.dataset.state = 'closed'; }, 3200);
    }

    // =====================================================================
    // API
    // =====================================================================
    async function api(path, { method = 'GET', body, raw = false } = {}) {
        const headers = {};
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        if (state.pin) headers['X-Bendahara-Pin'] = state.pin;

        let res;
        try {
            res = await fetch(API + path, {
                method,
                headers,
                body: body !== undefined ? JSON.stringify(body) : undefined,
            });
        } catch {
            throw new Error('Tidak bisa terhubung ke server. Pastikan aplikasi dan MySQL (XAMPP) masih berjalan.');
        }

        if (!res.ok) {
            let msg = await res.text();
            try {
                const j = JSON.parse(msg);
                msg = typeof j === 'string' ? j : (j.detail || j.title || msg);
            } catch { /* teks biasa */ }
            if (res.status === 403 && state.role === 'bendahara') {
                setRole('anggota');
                toast('Sesi Bendahara berakhir (PIN berubah). Silakan masukkan PIN lagi.');
            }
            throw new Error(msg || `Terjadi kesalahan (${res.status}).`);
        }

        if (raw) return res;
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('application/json')) return res.json();
        return res.text();
    }

    async function refresh() {
        state.data = await api('/dashboard');
        if (!state.data.siswaList.some((s) => s.id === state.selectedMemberId)) {
            state.selectedMemberId = state.data.siswaList[0]?.id ?? null;
        }
        renderShell();
        rerenderSection();
    }

    async function jalankan(aksi) {
        try {
            await aksi();
        } catch (e) {
            toast(e.message);
        }
    }

    // =====================================================================
    // Animasi kecil (pengganti AnimatedNumber & AnimatedProgressRing)
    // =====================================================================
    const numPrev = new Map();
    let ringPrevPercent = null;

    function fmtNum(v, currency) {
        return currency ? rupiah(v) : Math.round(v).toLocaleString('id-ID');
    }

    function animNum(key, value, { currency = true, suffix = '' } = {}) {
        const to = Number(value) || 0;
        const from = numPrev.has(key) ? numPrev.get(key) : to;
        numPrev.set(key, to);
        return `<span class="tabular-nums" data-num data-from="${from}" data-to="${to}" data-currency="${currency ? 1 : 0}" data-suffix="${esc(suffix)}">${fmtNum(from, currency)}${esc(suffix)}</span>`;
    }

    function runNumberAnims(root) {
        $$('[data-num]', root).forEach((el) => {
            const from = +el.dataset.from;
            const to = +el.dataset.to;
            const currency = el.dataset.currency === '1';
            const suffix = el.dataset.suffix || '';
            if (from === to || reducedMotion) {
                el.textContent = fmtNum(to, currency) + suffix;
                return;
            }
            const start = performance.now();
            const dur = 520;
            const step = (now) => {
                const t = Math.min(1, (now - start) / dur);
                const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
                el.textContent = fmtNum(from + (to - from) * eased, currency) + suffix;
                if (t < 1) requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
        });
    }

    function progressRing(percent) {
        const size = 56;
        const stroke = 5;
        const clamped = Math.max(0, Math.min(100, percent));
        const r = (size - stroke) / 2;
        const c = 2 * Math.PI * r;
        const target = c - (clamped / 100) * c;
        const from = ringPrevPercent == null ? c : c - (ringPrevPercent / 100) * c;
        ringPrevPercent = clamped;
        return `
        <div class="relative inline-flex items-center justify-center shrink-0" style="width:${size}px;height:${size}px">
            <svg width="${size}" height="${size}" class="-rotate-90">
                <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="currentColor" stroke-width="${stroke}" class="text-slate-200"></circle>
                <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round"
                        stroke-dasharray="${c}" style="stroke-dashoffset:${from}" data-ring-target="${target}" class="kas-ring-progress text-teal-700"></circle>
            </svg>
            <span class="absolute text-[11px] font-semibold font-mono tabular-nums text-slate-800">${clamped}%</span>
        </div>`;
    }

    function runRingAnims(root) {
        $$('[data-ring-target]', root).forEach((el) => {
            requestAnimationFrame(() => requestAnimationFrame(() => {
                el.style.strokeDashoffset = el.dataset.ringTarget;
            }));
        });
    }

    function afterRender(root) {
        runNumberAnims(root);
        runRingAnims(root);
    }

    // =====================================================================
    // Shell: sidebar, header, mode akses
    // =====================================================================
    function renderShell() {
        const d = state.data;
        const nav = NAV.find((n) => n.id === state.section) || NAV[0];
        $$('[data-bind="namaKelompok"]').forEach((el) => { el.textContent = d ? d.namaKelompok : ''; });
        $$('[data-bind="jumlahAnggota"]').forEach((el) => { el.textContent = d ? d.siswaList.length : 0; });
        $$('[data-bind="judulHalaman"]').forEach((el) => { el.textContent = nav.label; });

        $$('[data-role-only]').forEach((el) => { el.hidden = el.dataset.roleOnly !== state.role; });
        $$('[data-seg]').forEach((el) => {
            setClasses(el, el.dataset.seg === state.role, 'bg-white text-slate-900 shadow-sm', 'text-slate-600 hover:text-slate-900');
        });

        $$('[data-nav]').forEach((btn) => {
            const active = btn.dataset.nav === state.section;
            setClasses(btn, active, 'text-slate-900', 'text-slate-600 hover:text-slate-900 hover:bg-slate-50');
            const svg = btn.querySelector('svg');
            setClasses(svg, active, 'text-teal-700', '');
        });
        updateNavIndicators();
    }

    function updateNavIndicators(instant = false) {
        $$('[data-nav-root]').forEach((root) => {
            const ind = root.querySelector('[data-nav-indicator]');
            const btn = root.querySelector(`[data-nav="${state.section}"]`);
            if (!ind || !btn) return;
            if (instant || !ind.dataset.ready) ind.style.transition = 'none';
            ind.style.height = `${btn.offsetHeight}px`;
            ind.style.transform = `translateY(${btn.offsetTop}px)`;
            ind.style.opacity = '1';
            if (instant || !ind.dataset.ready) {
                void ind.offsetHeight;
                ind.style.transition = '';
                ind.dataset.ready = '1';
            }
        });
    }

    function setRole(role) {
        state.role = role;
        if (role === 'anggota') {
            state.pin = null;
            sessionStorage.removeItem(PIN_KEY);
        }
        renderShell();
        renderSection(false);
    }

    function setSection(id) {
        if (id === state.section) return;
        const root = $('#section-root');
        state.section = id;
        renderShell();
        if (reducedMotion) { renderSection(false); return; }
        root.classList.remove('kas-section-in');
        root.classList.add('kas-section-out');
        setTimeout(() => {
            root.classList.remove('kas-section-out');
            renderSection(true);
        }, 150);
    }

    // =====================================================================
    // Render halaman
    // =====================================================================
    function renderSection(animate) {
        const root = $('#section-root');
        if (!state.data) return;
        numPrev.clear();
        ringPrevPercent = null;

        if (state.section === 'patungan') {
            state.bills.expandedId = state.data.pengeluaranList[0]?.idTagihan ?? null;
            state.bills.memberSearch = {};
        }

        root.innerHTML = buildSection();
        afterSectionMount(root);

        if (animate) {
            root.classList.remove('kas-section-in');
            void root.offsetWidth;
            root.classList.add('kas-section-in');
        }
    }

    // Dipanggil setelah data berubah (tanpa animasi pindah halaman)
    function rerenderSection() {
        const root = $('#section-root');
        if (!state.data) return;
        if (state.section === 'patungan' && $('#bill-list', root)) {
            renderBillList();
            return;
        }
        root.innerHTML = buildSection();
        afterSectionMount(root);
    }

    function buildSection() {
        switch (state.section) {
            case 'patungan': return billsSection();
            case 'utang': return debtSection();
            case 'laporan': return laporanSection();
            default: return overviewSection();
        }
    }

    function afterSectionMount(root) {
        if (state.section === 'patungan') renderBillList();
        if (state.section === 'laporan' && state.laporanTab === 'ekspor') loadReportText();
        afterRender(root);
    }

    // ---------------------------------------------------------------------
    // RINGKASAN
    // ---------------------------------------------------------------------
    function overviewSection() {
        const d = state.data;
        const o = d.ringkasan;

        return `
        <div class="space-y-6">
            ${state.role === 'anggota' ? personalSummary() : ''}

            <section class="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div class="bg-white border border-slate-200 rounded-xl p-5">
                    <div class="text-xs font-medium text-slate-500">Sisa Saldo Kas Kelompok</div>
                    <div class="text-2xl font-bold font-mono mt-1.5 ${o.sisaSaldoKas >= 0 ? 'text-slate-900' : 'text-red-600'}">
                        ${animNum('sisaSaldo', o.sisaSaldoKas)}
                    </div>
                    <div class="text-xs text-slate-500 mt-2">
                        Saldo awal ${rupiah(d.saldoAwalKas)} · ${d.siswaList.length} anggota
                    </div>
                </div>

                <div class="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-3">
                    <div>
                        <div class="text-xs font-medium text-slate-500">Dana Terkumpul</div>
                        <div class="text-2xl font-bold font-mono text-emerald-700 mt-1.5">
                            ${animNum('terkumpul', o.totalTerkumpulSemua)}
                        </div>
                        <div class="text-xs text-slate-500 mt-2">
                            Dari total <span class="font-mono text-slate-700">${rupiah(o.totalSeluruhPengeluaran)}</span>
                        </div>
                    </div>
                    ${progressRing(o.persenTerkumpul)}
                </div>

                <div class="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
                    <div>
                        <div class="text-xs font-medium text-slate-500">Sisa Kekurangan / Tunggakan</div>
                        <div class="text-2xl font-bold font-mono mt-1.5 ${o.totalKekuranganSemua > 0 ? 'text-amber-700' : 'text-emerald-700'}">
                            ${animNum('kekurangan', o.totalKekuranganSemua)}
                        </div>
                    </div>
                    <div class="mt-2">
                        <button type="button" data-action="wa-rekap" class="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800">
                            ${icon('message-square-share', 'w-3.5 h-3.5')}
                            Kirim Rekap Tagihan ke WA
                        </button>
                    </div>
                </div>
            </section>

            <section class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div class="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div class="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
                        <h3 class="text-base font-semibold text-slate-900">Tagihan Terbaru</h3>
                        <button type="button" data-nav-to="patungan" class="text-xs font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap shrink-0">Lihat Semua</button>
                    </div>
                    ${d.pengeluaranList.length === 0
                        ? '<div class="p-8 text-center text-sm text-slate-500">Belum ada data pengeluaran.</div>'
                        : `<div class="divide-y divide-slate-100">${d.pengeluaranList.slice(0, 5).map((b) => `
                            <div class="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50/80 transition-colors">
                                <div class="min-w-0 flex-1">
                                    <div class="font-medium text-sm text-slate-900 truncate">${esc(b.namaPengeluaran)}</div>
                                    <div class="text-xs text-slate-500 mt-0.5">${esc(b.kategori)} · ${tanggalIndo(b.tanggal)}</div>
                                </div>
                                <div class="text-right shrink-0">
                                    <div class="text-sm font-semibold font-mono tabular-nums text-slate-900">${rupiah(b.totalBiaya)}</div>
                                    <div class="text-xs font-mono tabular-nums mt-0.5 ${b.progress.kekurangan === 0 ? 'text-emerald-700' : 'text-amber-700'}">
                                        ${b.progress.lunasCount}/${b.progress.totalCount} Lunas
                                    </div>
                                </div>
                            </div>`).join('')}</div>`}
                </div>

                <div class="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5">
                    <h3 class="text-base font-semibold text-slate-900">Pengeluaran per Kategori</h3>
                    <div class="mt-4 space-y-3.5">
                        ${d.kategoriTotals.length === 0
                            ? '<p class="text-sm text-slate-500">Belum ada kategori terisi.</p>'
                            : d.kategoriTotals.map((k, i) => `
                                <div class="space-y-1.5">
                                    <div class="flex items-center justify-between text-xs">
                                        <span class="font-medium text-slate-700">${esc(k.kategori)}</span>
                                        <span class="font-mono font-semibold tabular-nums text-slate-900">${rupiah(k.total)}</span>
                                    </div>
                                    <div class="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                                        <div class="kas-bar-grow h-full bg-teal-700 rounded-full origin-left" style="width:${k.pct}%;animation-delay:${i * 60}ms"></div>
                                    </div>
                                </div>`).join('')}
                    </div>
                </div>
            </section>
        </div>`;
    }

    function personalSummary() {
        const d = state.data;
        const member = d.siswaList.find((s) => s.id === state.selectedMemberId) || d.siswaList[0];
        if (!member) return '';
        const r = d.ringkasanAnggota.find((x) => x.siswaId === member.id) || { totalTanggungan: 0, sudahBayar: 0, belumBayar: 0 };
        const myBills = d.pengeluaranList
            .map((bill) => ({ bill, entry: bill.statusBayar.find((sb) => sb.siswaId === member.id) }))
            .filter((x) => x.entry);

        return `
        <section class="kas-rise bg-white border border-slate-200 rounded-xl p-5">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
                <div class="flex items-center gap-3">
                    <div class="w-9 h-9 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
                        ${icon('user-check', 'w-4 h-4')}
                    </div>
                    <div>
                        <h2 class="text-base font-semibold text-slate-900">Cek Status Pembayaran Saya</h2>
                        <p class="text-xs text-slate-500">Mode Anggota Kelas (Hanya Lihat)</p>
                    </div>
                </div>

                <select aria-label="Pilih nama anggota" data-input="select-member"
                        class="px-3 py-1.5 text-sm font-medium border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600">
                    ${d.siswaList.map((s) => `<option value="${esc(s.id)}" ${s.id === member.id ? 'selected' : ''}>${esc(s.nama)} (${esc(s.npm)})</option>`).join('')}
                </select>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4">
                <div>
                    <div class="text-xs text-slate-500">Total Porsi</div>
                    <div class="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">${rupiah(r.totalTanggungan)}</div>
                </div>
                <div>
                    <div class="text-xs text-slate-500">Sudah Lunas</div>
                    <div class="text-lg font-bold font-mono tabular-nums text-emerald-700 mt-0.5">${rupiah(r.sudahBayar)}</div>
                </div>
                <div>
                    <div class="text-xs text-slate-500">Belum Dibayar</div>
                    <div class="text-lg font-bold font-mono tabular-nums mt-0.5 ${r.belumBayar > 0 ? 'text-red-600' : 'text-emerald-700'}">${rupiah(r.belumBayar)}</div>
                </div>
            </div>

            <div class="mt-4 pt-3 border-t border-slate-100 divide-y divide-slate-100">
                ${myBills.map(({ bill, entry }) => `
                    <div class="py-2.5 flex items-center justify-between gap-3 text-sm">
                        <div class="min-w-0">
                            <div class="font-medium text-slate-900 truncate">${esc(bill.namaPengeluaran)}</div>
                            <div class="text-xs text-slate-500">${esc(bill.kategori)} · ${tanggalIndo(bill.tanggal)}</div>
                        </div>
                        <div class="flex items-center gap-3 shrink-0">
                            <span class="font-mono font-semibold tabular-nums text-slate-900">${rupiah(entry.porsi)}</span>
                            ${entry.isLunas
                                ? `<span class="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">${icon('circle-check', 'w-3.5 h-3.5')}Lunas</span>`
                                : `<span class="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">${icon('clock-3', 'w-3.5 h-3.5')}Belum</span>`}
                        </div>
                    </div>`).join('')}
            </div>
        </section>`;
    }

    // ---------------------------------------------------------------------
    // TAGIHAN
    // ---------------------------------------------------------------------
    function billsSection() {
        const isB = state.role === 'bendahara';
        return `
        <div class="space-y-5">
            <div class="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
                <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div class="relative flex-1 max-w-md">
                        ${icon('search', 'w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none')}
                        <input type="text" data-input="bill-search" value="${esc(state.bills.search)}"
                               placeholder="Cari nama tagihan atau ID (misal: Hosting, TGH-001)..."
                               class="w-full pl-9 pr-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600" />
                    </div>

                    ${isB
                        ? `<button type="button" data-action="new-bill" class="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0">
                                ${icon('plus', 'w-4 h-4')}
                                Buat Tagihan Patungan
                           </button>`
                        : `<button type="button" data-action="open-pin" class="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200/70 transition-colors whitespace-nowrap shrink-0">
                                ${icon('lock', 'w-4 h-4')}
                                Mode Lihat Saja · Buka Mode Bendahara
                           </button>`}
                </div>

                <div id="bill-cats" class="flex items-center gap-1.5 overflow-x-auto pb-1">${billCategoryChips()}</div>
            </div>

            <div id="bill-list"></div>
        </div>`;
    }

    function billCategoryChips() {
        return ['Semua', ...state.data.kategori].map((cat) => {
            const active = state.bills.category === cat;
            return `<button type="button" data-bill-cat="${esc(cat)}" class="px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${active
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'}">${esc(cat)}</button>`;
        }).join('');
    }

    function filteredBills() {
        const q = state.bills.search.trim().toLowerCase();
        return state.data.pengeluaranList.filter((b) => {
            const catMatch = state.bills.category === 'Semua' || b.kategori === state.bills.category;
            const textMatch = !q
                || b.namaPengeluaran.toLowerCase().includes(q)
                || b.idTagihan.toLowerCase().includes(q)
                || b.kategori.toLowerCase().includes(q);
            return catMatch && textMatch;
        });
    }

    function renderBillList() {
        const list = $('#bill-list');
        if (!list) return;
        const bills = filteredBills();
        if (bills.length === 0) {
            list.innerHTML = `
            <div class="bg-white border border-slate-200 rounded-xl p-10 text-center">
                <h3 class="text-base font-semibold text-slate-900">Tidak ada tagihan yang sesuai filter</h3>
                <p class="text-sm text-slate-500 mt-1">Ubah kata kunci pencarian atau pilih kategori lain.</p>
            </div>`;
            return;
        }
        list.innerHTML = `<div class="space-y-4">${bills.map(billCard).join('')}</div>`;
    }

    function billCard(bill) {
        const map = siswaMap();
        const prog = bill.progress;
        const isB = state.role === 'bendahara';
        const expanded = state.bills.expandedId === bill.idTagihan;
        const payer = bill.paidById === 'kas' ? 'Kas Bendahara' : `Talangan ${map.get(bill.paidById)?.nama ?? 'Anggota'}`;
        const sep = '<span aria-hidden="true">·</span>';

        return `
        <div class="bg-white border border-slate-200 rounded-xl overflow-hidden" data-bill="${esc(bill.idTagihan)}">
            <div class="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <button type="button" data-action="toggle-bill" class="flex items-start gap-3 text-left min-w-0 flex-1 group" aria-expanded="${expanded}">
                    ${icon('chevron-down', `w-5 h-5 text-slate-400 mt-0.5 shrink-0 transition-transform duration-200 ${expanded ? 'rotate-180 text-slate-700' : ''}`, 'data-chevron')}
                    <div class="min-w-0 flex-1">
                        <div class="flex flex-wrap items-center gap-2">
                            <h3 class="text-base font-semibold text-slate-900 group-hover:text-teal-700 transition-colors">${esc(bill.namaPengeluaran)}</h3>
                        </div>
                        <div class="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-1.5">
                            <span class="font-mono text-slate-600">${esc(bill.idTagihan)}</span>${sep}
                            <span>${esc(bill.kategori)}</span>${sep}
                            <span>${tanggalIndo(bill.tanggal)}</span>${sep}
                            <span>${esc(payer)}</span>${sep}
                            <span>${bill.modePatungan === 'equal' ? 'Bagi Rata' : 'Skala Prioritas'}</span>
                            ${bill.pajakPersen > 0 ? `${sep}<span>Pajak/Admin ${Number(bill.pajakPersen)}%</span>` : ''}
                        </div>
                    </div>
                </button>

                <div class="flex flex-wrap items-center justify-between md:justify-end gap-4 shrink-0">
                    <div class="md:text-right">
                        <div class="text-lg font-bold font-mono tabular-nums text-slate-900">${rupiah(bill.totalBiaya)}</div>
                        <div class="text-xs font-mono tabular-nums text-slate-500">Terkumpul ${rupiah(prog.terkumpul)} (${prog.lunasCount}/${prog.totalCount})</div>
                    </div>

                    <div class="flex items-center gap-1.5">
                        <button type="button" data-action="wa-bill" class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 transition-colors whitespace-nowrap shrink-0">
                            ${icon('message-square-share', 'w-3.5 h-3.5')}
                            Teks WA
                        </button>
                        ${isB ? `
                        <button type="button" data-action="edit-bill" class="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors" title="Edit Tagihan" aria-label="Edit ${esc(bill.namaPengeluaran)}">
                            ${icon('pencil', 'w-4 h-4')}
                        </button>
                        <button type="button" data-action="delete-bill" class="p-2 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors" title="Hapus Tagihan" aria-label="Hapus ${esc(bill.namaPengeluaran)}">
                            ${icon('trash-2', 'w-4 h-4')}
                        </button>` : ''}
                    </div>
                </div>
            </div>

            <div class="px-5 pb-3">
                <div class="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                    <div class="h-full transition-all duration-300 rounded-full ${prog.kekurangan === 0 ? 'bg-emerald-600' : 'bg-teal-700'}" style="width:${prog.percent}%"></div>
                </div>
            </div>

            ${expanded ? `<div class="kas-collapse overflow-hidden border-t border-slate-200 bg-slate-50/60" data-panel>${billPanel(bill)}</div>` : ''}
        </div>`;
    }

    function billPanel(bill) {
        return `
        <div class="p-5 space-y-3">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div class="text-xs font-medium text-slate-600">
                    Daftar Pelunasan Anggota · Kurang
                    <span class="font-mono font-semibold text-slate-900 tabular-nums">${rupiah(bill.progress.kekurangan)}</span>
                    ${bill.catatan ? `<span class="text-slate-500"> · Catatan: ${esc(bill.catatan)}</span>` : ''}
                </div>

                <div class="relative w-full sm:w-64">
                    ${icon('search', 'w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none')}
                    <input type="text" data-input="member-search" value="${esc(state.bills.memberSearch[bill.idTagihan] || '')}"
                           placeholder="Cari nama / NPM siswa..."
                           class="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600" />
                </div>
            </div>

            <div class="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <table class="w-full text-left border-collapse">
                    <thead>
                        <tr class="border-b border-slate-200 text-xs text-slate-500 bg-slate-50/70">
                            <th class="py-2.5 px-4 font-medium">Nama Anggota</th>
                            <th class="py-2.5 px-4 font-medium hidden sm:table-cell">NPM</th>
                            <th class="py-2.5 px-4 font-medium text-right">Bobot</th>
                            <th class="py-2.5 px-4 font-medium text-right">Porsi Bayar</th>
                            <th class="py-2.5 px-4 font-medium text-right">Status</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-100 text-sm" data-tbody>${billRows(bill)}</tbody>
                </table>
            </div>
        </div>`;
    }

    function billRows(bill) {
        const map = siswaMap();
        const isB = state.role === 'bendahara';
        const q = (state.bills.memberSearch[bill.idTagihan] || '').trim().toLowerCase();
        return bill.statusBayar
            .filter((sb) => {
                if (!q) return true;
                const m = map.get(sb.siswaId);
                return (m?.nama.toLowerCase().includes(q) ?? false) || (m?.npm.toLowerCase().includes(q) ?? false);
            })
            .map((sb) => {
                const m = map.get(sb.siswaId);
                const status = isB
                    ? `<button type="button" data-action="toggle-paid" data-siswa="${esc(sb.siswaId)}"
                               class="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 ${sb.isLunas
                                   ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                                   : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'}">
                            ${icon('check', `w-3.5 h-3.5 ${sb.isLunas ? 'opacity-100' : 'opacity-30'}`)}
                            ${sb.isLunas ? 'Lunas' : 'Tandai Lunas'}
                       </button>`
                    : `<span class="text-xs font-semibold ${sb.isLunas ? 'text-emerald-700' : 'text-amber-700'}">${sb.isLunas ? 'Lunas' : 'Belum Bayar'}</span>`;
                return `
                <tr class="hover:bg-slate-50/70 transition-colors">
                    <td class="py-2.5 px-4 font-medium text-slate-900">${esc(m?.nama ?? sb.siswaId)}</td>
                    <td class="py-2.5 px-4 font-mono text-xs text-slate-500 tabular-nums hidden sm:table-cell">${esc(m?.npm ?? '-')}</td>
                    <td class="py-2.5 px-4 font-mono text-xs text-slate-600 tabular-nums text-right">${Number(sb.bobot)}x</td>
                    <td class="py-2.5 px-4 font-mono font-semibold text-slate-900 tabular-nums text-right">${rupiah(sb.porsi)}</td>
                    <td class="py-2.5 px-4 text-right">${status}</td>
                </tr>`;
            }).join('');
    }

    function findBill(id) {
        return state.data.pengeluaranList.find((b) => b.idTagihan === id);
    }

    function animateHeight(el, from, to, done) {
        if (reducedMotion) { done && done(); return; }
        el.style.height = `${from}px`;
        el.style.opacity = from === 0 ? '0' : '1';
        void el.offsetHeight;
        el.style.height = `${to}px`;
        el.style.opacity = to === 0 ? '0' : '1';
        const end = () => { el.removeEventListener('transitionend', end); done && done(); };
        el.addEventListener('transitionend', end);
        setTimeout(end, 260);
    }

    function toggleBill(card) {
        const id = card.dataset.bill;
        const wasOpen = state.bills.expandedId === id;

        // Tutup yang sedang terbuka (hanya satu yang bisa terbuka, sama seperti versi React)
        const openCard = state.bills.expandedId
            ? $(`[data-bill="${CSS.escape(state.bills.expandedId)}"]`, $('#bill-list'))
            : null;
        if (openCard) collapseCard(openCard);

        state.bills.expandedId = wasOpen ? null : id;
        if (!wasOpen) expandCard(card);
    }

    function collapseCard(card) {
        const panel = card.querySelector('[data-panel]');
        setClasses(card.querySelector('[data-chevron]'), false, 'rotate-180 text-slate-700', '');
        card.querySelector('[data-action="toggle-bill"]').setAttribute('aria-expanded', 'false');
        if (!panel) return;
        animateHeight(panel, panel.offsetHeight, 0, () => panel.remove());
    }

    function expandCard(card) {
        const bill = findBill(card.dataset.bill);
        if (!bill) return;
        setClasses(card.querySelector('[data-chevron]'), true, 'rotate-180 text-slate-700', '');
        card.querySelector('[data-action="toggle-bill"]').setAttribute('aria-expanded', 'true');
        card.insertAdjacentHTML('beforeend', `<div class="kas-collapse overflow-hidden border-t border-slate-200 bg-slate-50/60" data-panel>${billPanel(bill)}</div>`);
        const panel = card.querySelector('[data-panel]');
        const h = panel.scrollHeight;
        animateHeight(panel, 0, h, () => { panel.style.height = ''; });
    }

    // ---------------------------------------------------------------------
    // SEDERHANA UTANG
    // ---------------------------------------------------------------------
    function debtSection() {
        const u = state.data.utang;
        return `
        <div class="space-y-6">
            <div class="bg-white border border-slate-200 rounded-xl p-5 flex items-start gap-3.5">
                <div class="w-9 h-9 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center shrink-0 mt-0.5">
                    ${icon('info', 'w-4 h-4')}
                </div>
                <div class="text-sm text-slate-600 leading-relaxed">
                    <strong class="text-slate-900">Cara Kerja Penyederhanaan Utang (Debt Simplification):</strong>
                    Ketika ada beberapa anggota yang saling menalangi biaya (misal Nadia menalangi konsumsi dan Dimas
                    menalangi sewa alat), sistem menghitung selisih bersih tiap anggota lalu memangkas jumlah transfer
                    agar penyelesaian utang cukup dilakukan seminimal mungkin.
                </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div class="bg-white border border-slate-200 rounded-xl p-5">
                    <div class="text-xs text-slate-500">Total Utang Talangan Aktif</div>
                    <div class="text-2xl font-bold font-mono text-slate-900 mt-1">${animNum('talangan', u.totalTalanganAktif)}</div>
                </div>
                <div class="bg-white border border-slate-200 rounded-xl p-5">
                    <div class="text-xs text-slate-500">Transaksi Utang Awal</div>
                    <div class="text-2xl font-bold font-mono text-slate-900 mt-1">${animNum('rawEdges', u.rawDebtEdges, { currency: false, suffix: ' kewajiban' })}</div>
                </div>
                <div class="bg-white border border-slate-200 rounded-xl p-5">
                    <div class="text-xs text-slate-500">Setelah Disederhanakan</div>
                    <div class="text-2xl font-bold font-mono text-teal-700 mt-1">${animNum('transfers', u.transfers.length, { currency: false, suffix: ' transfer' })}</div>
                </div>
            </div>

            <section class="space-y-3">
                <h3 class="text-base font-semibold text-slate-900">Rekomendasi Transfer Penyelesaian Utang</h3>
                ${debtGraph(u.transfers, u.rawDebtEdges)}
            </section>

            <section class="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div class="px-5 py-4 border-b border-slate-200">
                    <h3 class="text-base font-semibold text-slate-900">Neraca Talangan per Anggota</h3>
                    <p class="text-xs text-slate-500 mt-0.5">Angka positif berarti anggota berhak menerima penggantian; negatif berarti masih perlu membayar.</p>
                </div>
                <div class="overflow-x-auto">
                    <table class="w-full text-left border-collapse">
                        <thead>
                            <tr class="border-b border-slate-200 bg-slate-50/70 text-xs text-slate-500">
                                <th class="py-3 px-5 font-medium">Nama Anggota</th>
                                <th class="py-3 px-5 font-medium">NPM/NIM</th>
                                <th class="py-3 px-5 font-medium text-right">Menalangi</th>
                                <th class="py-3 px-5 font-medium text-right">Saldo Bersih Talangan</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100 text-sm">
                            ${u.memberBalances.map((m) => {
                                const net = m.netBalance;
                                const cls = net > 0 ? 'text-emerald-700' : net < 0 ? 'text-red-600' : 'text-slate-500';
                                const label = net > 0 ? `+${rupiah(net)} (Piutang)` : net < 0 ? `${rupiah(net)} (Utang)` : 'Rp 0 (Impas)';
                                return `
                                <tr class="hover:bg-slate-50/80 transition-colors">
                                    <td class="py-3 px-5 font-medium text-slate-900">${esc(m.nama)}</td>
                                    <td class="py-3 px-5 font-mono text-xs text-slate-500 tabular-nums">${esc(m.npm)}</td>
                                    <td class="py-3 px-5 font-mono tabular-nums text-slate-700 text-right">${rupiah(m.totalTalangan)}</td>
                                    <td class="py-3 px-5 font-mono font-semibold tabular-nums text-right ${cls}">${label}</td>
                                </tr>`;
                            }).join('')}
                        </tbody>
                    </table>
                </div>
            </section>
        </div>`;
    }

    function debtGraph(transfers, rawEdges) {
        if (transfers.length === 0) {
            return `
            <div class="border border-slate-200 bg-white rounded-xl p-8 text-center">
                <div class="mx-auto w-10 h-10 rounded-full bg-emerald-50 text-emerald-700 flex items-center justify-center mb-3">
                    ${icon('circle-check', 'w-5 h-5')}
                </div>
                <h4 class="text-base font-semibold text-slate-900">Tidak Ada Utang Talangan Antar Anggota</h4>
                <p class="text-sm text-slate-500 mt-1 max-w-md mx-auto">Semua pengeluaran talangan pribadi sudah lunas atau seluruh tagihan menggunakan Kas Bendahara.</p>
            </div>`;
        }
        return `
        <div class="space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
                <div class="text-sm text-slate-600">
                    Algoritma menyederhanakan
                    <span class="font-mono font-semibold text-slate-900 tabular-nums">${rawEdges}</span>
                    kewajiban mentah menjadi
                    <span class="font-mono font-semibold text-teal-700 tabular-nums">${transfers.length}</span>
                    transfer optimal.
                </div>
            </div>

            <div class="grid grid-cols-1 gap-3">
                ${transfers.map((t, i) => `
                <div class="kas-rise border border-slate-200 bg-white rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:border-slate-300 transition-colors" style="animation-delay:${i * 50}ms">
                    <div class="flex items-center gap-3 min-w-0 flex-1">
                        <div class="min-w-0">
                            <div class="text-xs text-slate-500">Pengirim</div>
                            <div class="text-sm font-semibold text-slate-900 truncate">${esc(t.fromNama)}</div>
                            <div class="text-xs font-mono text-slate-500 tabular-nums">${esc(t.fromNpm)}</div>
                        </div>

                        <div class="flex items-center gap-2 px-2 shrink-0">
                            <svg width="56" height="16" viewBox="0 0 56 16" class="text-teal-700 hidden sm:block">
                                <line x1="2" y1="8" x2="48" y2="8" stroke="currentColor" stroke-width="2" stroke-dasharray="4 4" class="debt-flow-line" style="animation-delay:${i * 90}ms"></line>
                                <polyline points="43,3 50,8 43,13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></polyline>
                            </svg>
                            ${icon('arrow-right', 'w-4 h-4 text-teal-700 sm:hidden')}
                        </div>

                        <div class="min-w-0">
                            <div class="text-xs text-slate-500">Penerima</div>
                            <div class="text-sm font-semibold text-slate-900 truncate">${esc(t.toNama)}</div>
                            <div class="text-xs font-mono text-slate-500 tabular-nums">${esc(t.toNpm)}</div>
                        </div>
                    </div>

                    <div class="sm:text-right border-t sm:border-t-0 pt-3 sm:pt-0 border-slate-100 shrink-0">
                        <div class="text-xs text-slate-500">Nominal Transfer</div>
                        <div class="text-lg font-bold font-mono tabular-nums text-teal-700">${rupiah(t.amount)}</div>
                    </div>
                </div>`).join('')}
            </div>
        </div>`;
    }

    // ---------------------------------------------------------------------
    // LAPORAN & ANGGOTA
    // ---------------------------------------------------------------------
    function laporanSection() {
        const tab = state.laporanTab;
        const seg = (id, label) => `
            <button type="button" data-laporan-tab="${id}" class="px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${tab === id
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'}">${label}</button>`;
        return `
        <div class="space-y-5">
            <div class="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                ${seg('ekspor', 'Laporan, Ekspor &amp; Audit Log')}
                ${seg('anggota', 'Daftar Anggota &amp; Pengaturan Kas')}
            </div>
            ${tab === 'ekspor' ? reportsSection() : membersSection()}
        </div>`;
    }

    function reportsSection() {
        const d = state.data;
        const isB = state.role === 'bendahara';
        const kat = encodeURIComponent(state.report.category);
        const btnOutline = 'inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0';

        return `
        <div class="space-y-6">
            <div class="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div>
                        <h3 class="text-base font-semibold text-slate-900">Generator Laporan Teks, CSV &amp; Backup JSON</h3>
                        <p class="text-xs text-slate-500 mt-0.5">Unduh laporan bersih sisa saldo kas atau ekspor ke patungan_kelas.json</p>
                    </div>

                    <div class="flex flex-wrap items-center gap-2">
                        <button type="button" data-action="wa-rekap" class="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0">
                            ${icon('message-square-share', 'w-4 h-4')}
                            Broadcast WA Rekap
                        </button>
                        <a href="${API}/laporan/teks?kategori=${kat}&unduh=true" download="laporan_sisa_saldo_kas.txt" class="${btnOutline}">
                            ${icon('file-text', 'w-4 h-4')}
                            Unduh .TXT
                        </a>
                        <a href="${API}/laporan/csv?kategori=${kat}" download="patungan_kelas_laporan.csv" class="${btnOutline}">
                            ${icon('file-spreadsheet', 'w-4 h-4')}
                            Unduh .CSV
                        </a>
                        <button type="button" data-action="backup-json" class="${btnOutline}">
                            ${icon('download', 'w-4 h-4')}
                            Backup JSON
                        </button>
                    </div>
                </div>

                <div class="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
                    <div class="flex items-center gap-1.5 overflow-x-auto">
                        ${['Semua', ...d.kategori].map((cat) => `
                            <button type="button" data-report-cat="${esc(cat)}" class="px-3 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${state.report.category === cat
                                ? 'bg-slate-900 text-white'
                                : 'bg-slate-100 text-slate-600 hover:text-slate-900'}">${esc(cat)}</button>`).join('')}
                    </div>

                    ${isB ? `
                    <div class="flex items-center gap-2">
                        <input type="file" accept="application/json,.json" data-input="restore-file" class="hidden" />
                        <button type="button" data-action="restore-json" class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0">
                            ${icon('upload', 'w-3.5 h-3.5')}
                            Restore JSON
                        </button>
                        <button type="button" data-action="reset-data" class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-red-600 transition-colors whitespace-nowrap shrink-0">
                            ${icon('rotate-ccw', 'w-3.5 h-3.5')}
                            Reset Data Contoh
                        </button>
                    </div>` : ''}
                </div>

                ${state.report.feedback ? `<p class="text-xs font-medium text-teal-700">${esc(state.report.feedback)}</p>` : ''}
            </div>

            <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div class="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div class="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                        <span class="text-sm font-semibold text-slate-900">Pratinjau Laporan Teks Bersih</span>
                        <button type="button" data-action="copy-report" class="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200/80 transition-colors whitespace-nowrap shrink-0">
                            ${icon('copy', 'w-3.5 h-3.5')}
                            Salin Teks
                        </button>
                    </div>
                    <pre id="report-preview" class="p-5 text-xs font-mono text-slate-800 bg-slate-50/70 overflow-x-auto max-h-[420px] overflow-y-auto leading-relaxed">${esc(state.report.text)}</pre>
                </div>

                <div class="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div class="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
                        ${icon('history', 'w-4 h-4 text-slate-500')}
                        <div><h3 class="text-sm font-semibold text-slate-900">Audit Log Transparansi</h3></div>
                    </div>
                    <div class="divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
                        ${d.auditLogs.length === 0
                            ? '<div class="p-6 text-center text-sm text-slate-500">Belum ada catatan aktivitas.</div>'
                            : d.auditLogs.map((log) => `
                            <div class="px-5 py-3.5 space-y-1">
                                <div class="flex items-center justify-between gap-2">
                                    <span class="text-xs font-semibold text-slate-900">${esc(log.action)}</span>
                                    <span class="text-[11px] font-mono tabular-nums text-slate-500">${esc(waktuIndo(log.timestamp))}</span>
                                </div>
                                <p class="text-xs text-slate-600 leading-relaxed">${esc(log.detail)}</p>
                                <div class="text-[11px] text-slate-400">Oleh: ${esc(log.actor)}</div>
                            </div>`).join('')}
                    </div>
                </div>
            </div>
        </div>`;
    }

    async function loadReportText() {
        try {
            const text = await api(`/laporan/teks?kategori=${encodeURIComponent(state.report.category)}`);
            state.report.text = text;
            const pre = $('#report-preview');
            if (pre) pre.textContent = text;
        } catch (e) {
            const pre = $('#report-preview');
            if (pre) pre.textContent = e.message;
        }
    }

    function membersSection() {
        const d = state.data;
        const isB = state.role === 'bendahara';
        const dis = isB ? '' : 'disabled';
        const inputCls = 'w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-100 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600';

        return `
        <div class="space-y-6">
            ${!isB ? `
            <div class="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div class="text-sm text-slate-600">
                    Anda sedang dalam <strong class="text-slate-900">Mode Anggota Kelas (Hanya Lihat)</strong>.
                    Penambahan siswa dan perubahan saldo kas hanya bisa dilakukan oleh Bendahara.
                </div>
                <button type="button" data-action="open-pin" class="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200/70 transition-colors whitespace-nowrap shrink-0">
                    ${icon('lock', 'w-3.5 h-3.5')}
                    Masuk Bendahara
                </button>
            </div>` : ''}

            <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div class="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div class="px-5 py-4 border-b border-slate-200">
                        <h3 class="text-base font-semibold text-slate-900">Daftar Anggota Kelompok (${d.siswaList.length})</h3>
                        <p class="text-xs text-slate-500 mt-0.5">Model Siswa: ID, Nama Lengkap, dan NPM/NIM</p>
                    </div>

                    ${isB ? `
                    <form id="member-form" class="p-5 border-b border-slate-200 bg-slate-50/70 space-y-3" autocomplete="off">
                        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <input type="text" name="nama" placeholder="Nama Lengkap"
                                   class="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600" />
                            <input type="text" name="npm" placeholder="NPM / NIM"
                                   class="px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600" />
                            <button type="submit" class="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0">
                                ${icon('plus', 'w-4 h-4')}
                                Tambah Siswa
                            </button>
                        </div>
                        ${state.memberError ? `<p class="text-xs text-red-600 font-medium">${esc(state.memberError)}</p>` : ''}
                    </form>` : ''}

                    <div class="overflow-x-auto">
                        <table class="w-full text-left border-collapse">
                            <thead>
                                <tr class="border-b border-slate-200 bg-slate-50/60 text-xs text-slate-500">
                                    <th class="py-2.5 px-5 font-medium">ID</th>
                                    <th class="py-2.5 px-5 font-medium">Nama Siswa</th>
                                    <th class="py-2.5 px-5 font-medium">NPM/NIM</th>
                                    <th class="py-2.5 px-5 font-medium">Peran</th>
                                    ${isB ? '<th class="py-2.5 px-5 font-medium text-right">Aksi</th>' : ''}
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-slate-100 text-sm">
                                ${d.siswaList.map((s) => `
                                <tr class="hover:bg-slate-50/80 transition-colors">
                                    <td class="py-3 px-5 font-mono text-xs text-slate-500">${esc(s.id)}</td>
                                    <td class="py-3 px-5 font-medium text-slate-900">${esc(s.nama)}</td>
                                    <td class="py-3 px-5 font-mono text-xs text-slate-600 tabular-nums">${esc(s.npm)}</td>
                                    <td class="py-3 px-5 text-xs text-slate-600">${esc(s.peran || 'Anggota')}</td>
                                    ${isB ? `
                                    <td class="py-3 px-5 text-right">
                                        <button type="button" data-action="delete-member" data-siswa="${esc(s.id)}" ${d.siswaList.length <= 1 ? 'disabled' : ''}
                                                class="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors disabled:opacity-30"
                                                title="Hapus anggota" aria-label="Hapus ${esc(s.nama)}">
                                            ${icon('trash-2', 'w-4 h-4')}
                                        </button>
                                    </td>` : ''}
                                </tr>`).join('')}
                            </tbody>
                        </table>
                    </div>
                </div>

                <div class="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5">
                    <h3 class="text-base font-semibold text-slate-900">Pengaturan Kas &amp; Keamanan</h3>
                    <p class="text-xs text-slate-500 mt-0.5">Konfigurasi identitas kelompok, saldo awal kas, serta PIN otorisasi Bendahara.</p>

                    <form id="settings-form" class="mt-5 space-y-4" autocomplete="off">
                        <div>
                            <label class="block text-xs font-medium text-slate-700 mb-1.5" for="set-nama">Nama Kelompok / Kelas</label>
                            <input id="set-nama" name="namaKelompok" type="text" ${dis} value="${esc(d.namaKelompok)}" class="${inputCls}" />
                        </div>
                        <div>
                            <label class="block text-xs font-medium text-slate-700 mb-1.5" for="set-saldo">Saldo Awal Kas Kelompok (Rp)</label>
                            <input id="set-saldo" name="saldoAwalKas" type="number" min="0" ${dis} value="${Number(d.saldoAwalKas)}"
                                   class="w-full px-3.5 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg disabled:bg-slate-100 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600" />
                        </div>
                        <div>
                            <label class="block text-xs font-medium text-slate-700 mb-1.5" for="set-pin">PIN Bendahara</label>
                            <input id="set-pin" name="pinBendahara" type="text" ${dis} value="${isB ? esc(state.pin || '') : '••••'}"
                                   class="w-full px-3.5 py-2 text-sm font-mono tracking-widest border border-slate-300 rounded-lg disabled:bg-slate-100 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600" />
                        </div>

                        ${state.settingsMsg.text ? `<p class="text-xs font-medium ${state.settingsMsg.error ? 'text-red-600' : 'text-emerald-700'}">${esc(state.settingsMsg.text)}</p>` : ''}

                        ${isB ? `
                        <button type="submit" class="w-full py-2 px-4 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors">
                            Simpan Pengaturan Kas
                        </button>` : ''}
                    </form>
                </div>
            </div>
        </div>`;
    }

    // =====================================================================
    // Modal umum
    // =====================================================================
    let lastFocus = null;

    function openModal(id) {
        const el = document.getElementById(id);
        if (!el) return;
        lastFocus = document.activeElement;
        el.dataset.state = 'open';
    }

    function closeModal(el) {
        if (!el) return;
        el.dataset.state = 'closed';
        if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus({ preventScroll: true });
    }

    function openModalsCount() {
        return $$('.kas-overlay[data-state="open"]').length;
    }

    // ---- PIN -------------------------------------------------------------
    function openPinModal() {
        const input = $('#bendahara-pin-input');
        input.value = '';
        $('#pin-error').hidden = true;
        openModal('pin-modal');
        setTimeout(() => input.focus(), 60);
    }

    async function submitPin(e) {
        e.preventDefault();
        const input = $('#bendahara-pin-input');
        const pin = input.value.trim();
        try {
            await api('/verifikasi-pin', { method: 'POST', body: { pin } });
            state.pin = pin;
            sessionStorage.setItem(PIN_KEY, pin);
            input.value = '';
            closeModal($('#pin-modal'));
            setRole('bendahara');
        } catch (err) {
            const box = $('#pin-error');
            box.textContent = err.message.includes('PIN') ? err.message : 'PIN salah. Periksa kembali PIN Bendahara Anda.';
            box.hidden = false;
            const card = $('#pin-card');
            card.classList.remove('kas-shake');
            void card.offsetWidth;
            card.classList.add('kas-shake');
        }
    }

    // ---- WhatsApp ----------------------------------------------------------
    let waText = '';
    function showWa(title, message) {
        waText = message;
        $('#wa-title').textContent = title;
        $('#wa-message').textContent = message;
        setCopyButton(false);
        openModal('wa-modal');
    }

    function setCopyButton(copied) {
        const btn = $('[data-action="copy-wa"]');
        if (!btn) return;
        btn.innerHTML = `${icon(copied ? 'check' : 'copy', 'w-4 h-4')}<span>${copied ? 'Teks Tersalin' : 'Salin Teks WA'}</span>`;
    }

    // ---- Konfirmasi --------------------------------------------------------
    let confirmAction = null;
    function confirmDialog({ title, message, okLabel = 'Hapus', onOk }) {
        $('#confirm-title').textContent = title;
        $('#confirm-message').textContent = message;
        $('#confirm-ok').textContent = okLabel;
        confirmAction = onOk;
        openModal('confirm-modal');
    }

    // ---- Tagihan (buat / edit) --------------------------------------------
    function openBillModal(bill) {
        const d = state.data;
        billForm.editing = bill || null;
        billForm.preview = null;

        $('#bill-modal-title').textContent = bill ? 'Edit Tagihan Patungan' : 'Buat Tagihan Patungan Baru';
        $('#bill-submit').textContent = bill ? 'Simpan Perubahan' : 'Buat Tagihan';
        showBillError('');

        $('#bill-kategori').innerHTML = d.kategori.map((k) => `<option value="${esc(k)}">${esc(k)}</option>`).join('');
        $('#bill-paidby').innerHTML = `<option value="kas">Kas Bendahara (Setor ke Kas Kelas)</option>`
            + d.siswaList.map((s) => `<option value="${esc(s.id)}">Ditalangin oleh ${esc(s.nama)} (${esc(s.npm)})</option>`).join('');

        $('#bill-nama').value = bill ? bill.namaPengeluaran : '';
        $('#bill-kategori').value = bill ? bill.kategori : 'Hosting & Tools';
        $('#bill-tanggal').value = bill ? bill.tanggal : hariIni();
        $('#bill-subtotal').value = bill ? Number(bill.subtotal) : 300000;
        $('#bill-pajak').value = bill ? Number(bill.pajakPersen) : 0;
        $('#bill-paidby').value = bill ? bill.paidById : 'kas';
        $('#bill-catatan').value = bill ? (bill.catatan || '') : '';

        billForm.mode = bill ? bill.modePatungan : 'equal';
        billForm.selected = bill ? bill.statusBayar.map((s) => s.siswaId) : d.siswaList.map((s) => s.id);
        billForm.weights = {};
        d.siswaList.forEach((s) => {
            const ada = bill?.statusBayar.find((sb) => sb.siswaId === s.id);
            billForm.weights[s.id] = ada ? Number(ada.bobot) : 1;
        });

        renderBillModeButtons();
        renderParticipants();
        schedulePreview();
        openModal('bill-modal');
        setTimeout(() => $('#bill-nama').focus(), 60);
    }

    function showBillError(msg) {
        const box = $('#bill-error');
        box.hidden = !msg;
        box.querySelector('[data-error-text]').textContent = msg;
    }

    function renderBillModeButtons() {
        $$('#bill-modal [data-mode]').forEach((b) => {
            setClasses(b, b.dataset.mode === billForm.mode, 'bg-white text-slate-900 shadow-sm', 'text-slate-600 hover:text-slate-900');
        });
    }

    function orderedSelection() {
        const urut = state.data.siswaList.map((s) => s.id);
        return urut.filter((id) => billForm.selected.includes(id));
    }

    function renderParticipants() {
        const d = state.data;
        $('#bill-selected-count').textContent = `Pilih anggota yang ikut menanggung (${billForm.selected.length} dari ${d.siswaList.length})`;
        $('#bill-participants').innerHTML = d.siswaList.map((s) => {
            const checked = billForm.selected.includes(s.id);
            const hasil = billForm.preview?.statusBayar.find((p) => p.siswaId === s.id);
            const w = billForm.weights[s.id] ?? 1;
            return `
            <div class="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm transition-colors ${checked ? 'bg-white' : 'bg-slate-50/70 opacity-70'}">
                <button type="button" data-toggle-student="${esc(s.id)}" class="flex items-center gap-3 min-w-0 text-left flex-1">
                    <span class="w-4 h-4 rounded flex items-center justify-center border shrink-0 transition-colors ${checked ? 'bg-teal-700 border-teal-700 text-white' : 'bg-white border-slate-300'}">
                        ${checked ? icon('check', 'w-3 h-3') : ''}
                    </span>
                    <div class="min-w-0">
                        <div class="font-medium text-slate-900 truncate">${esc(s.nama)}</div>
                        <div class="text-xs font-mono text-slate-500 tabular-nums">${esc(s.npm)}</div>
                    </div>
                </button>

                ${checked && billForm.mode === 'weighted' ? `
                <div class="flex items-center gap-1 shrink-0">
                    ${WEIGHTS.map((x) => `
                        <button type="button" data-weight="${x}" data-siswa="${esc(s.id)}" class="px-2 py-1 text-xs font-mono rounded border transition-colors ${w === x
                            ? 'bg-teal-50 border-teal-600 text-teal-800 font-semibold'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}">${x}x</button>`).join('')}
                </div>` : ''}

                <div class="text-right font-mono text-xs font-semibold tabular-nums text-slate-900 w-28 shrink-0">
                    ${checked && hasil ? rupiah(hasil.porsi) : '—'}
                </div>
            </div>`;
        }).join('');
        $('#bill-total').textContent = rupiah(billForm.preview ? billForm.preview.totalBiaya : 0);
    }

    // Porsi dihitung ulang oleh C# (POST /api/kas/preview) setiap input berubah
    function schedulePreview() {
        clearTimeout(billForm.timer);
        billForm.timer = setTimeout(runPreview, 80);
    }

    async function runPreview() {
        const seq = ++billForm.seq;
        const subtotal = Number($('#bill-subtotal').value) || 0;
        const pajak = Number($('#bill-pajak').value) || 0;
        const ids = orderedSelection();
        let hasil = null;
        if (ids.length > 0 && subtotal > 0 && pajak >= 0) {
            try {
                hasil = await api('/preview', {
                    method: 'POST',
                    body: {
                        subtotal,
                        pajakPersen: pajak,
                        modePatungan: billForm.mode,
                        peserta: ids.map((id) => ({ siswaId: id, bobot: billForm.weights[id] ?? 1 })),
                    },
                });
            } catch {
                hasil = null;
            }
        }
        if (seq !== billForm.seq) return; // ada input yang lebih baru
        billForm.preview = hasil;
        renderParticipants();
    }

    async function submitBill(e) {
        e.preventDefault();
        const nama = $('#bill-nama').value.trim();
        const subtotal = Number($('#bill-subtotal').value);
        const pajak = Number($('#bill-pajak').value);

        if (!nama) return showBillError('Nama pengeluaran wajib diisi.');
        if (Number.isNaN(subtotal) || subtotal <= 0) return showBillError('Nominal biaya harus lebih dari Rp 0 (tidak boleh minus atau nol).');
        if (Number.isNaN(pajak) || pajak < 0) return showBillError('Persentase pajak/admin tidak boleh negatif.');
        if (billForm.selected.length === 0) return showBillError('Pilih minimal 1 anggota untuk menghindari pembagian nol.');

        const body = {
            namaPengeluaran: nama,
            kategori: $('#bill-kategori').value,
            tanggal: $('#bill-tanggal').value || hariIni(),
            subtotal,
            pajakPersen: pajak,
            modePatungan: billForm.mode,
            paidById: $('#bill-paidby').value,
            catatan: $('#bill-catatan').value.trim(),
            peserta: orderedSelection().map((id) => ({
                siswaId: id,
                bobot: billForm.mode === 'equal' ? 1 : Math.max(0.1, billForm.weights[id] ?? 1),
            })),
        };

        const btn = $('#bill-submit');
        btn.disabled = true;
        try {
            if (billForm.editing) {
                await api(`/tagihan/${encodeURIComponent(billForm.editing.idTagihan)}`, { method: 'PUT', body });
            } else {
                await api('/tagihan', { method: 'POST', body });
            }
            closeModal($('#bill-modal'));
            await refresh();
        } catch (err) {
            showBillError(err.message);
        } finally {
            btn.disabled = false;
        }
    }

    // =====================================================================
    // Event
    // =====================================================================
    function bindEvents() {
        document.addEventListener('click', onClick);
        document.addEventListener('input', onInput);
        document.addEventListener('change', onChange);
        document.addEventListener('submit', onSubmit);
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            const open = $$('.kas-overlay[data-state="open"]');
            if (open.length) closeModal(open[open.length - 1]);
        });
        window.addEventListener('resize', () => updateNavIndicators(true));

        // Klik area gelap di luar kartu modal = tutup
        $$('.kas-overlay').forEach((ov) => {
            ov.addEventListener('click', (e) => {
                if (!e.target.closest('[data-stop-close]')) closeModal(ov);
            });
        });

        ['#bill-subtotal', '#bill-pajak'].forEach((sel) => $(sel)?.addEventListener('input', schedulePreview));
        $('#confirm-ok')?.addEventListener('click', async () => {
            const aksi = confirmAction;
            confirmAction = null;
            closeModal($('#confirm-modal'));
            if (aksi) await jalankan(aksi);
        });
    }

    function onClick(e) {
        const t = e.target;

        const nav = t.closest('[data-nav]');
        if (nav) {
            setSection(nav.dataset.nav);
            closeModal($('#mobile-nav'));
            return;
        }
        const navTo = t.closest('[data-nav-to]');
        if (navTo) { setSection(navTo.dataset.navTo); return; }

        const billCat = t.closest('[data-bill-cat]');
        if (billCat) {
            state.bills.category = billCat.dataset.billCat;
            $('#bill-cats').innerHTML = billCategoryChips();
            renderBillList();
            return;
        }

        const repCat = t.closest('[data-report-cat]');
        if (repCat) {
            state.report.category = repCat.dataset.reportCat;
            rerenderSection();
            return;
        }

        const lapTab = t.closest('[data-laporan-tab]');
        if (lapTab) {
            state.laporanTab = lapTab.dataset.laporanTab;
            state.settingsMsg = { text: '', error: false };
            state.memberError = '';
            rerenderSection();
            return;
        }

        const student = t.closest('[data-toggle-student]');
        if (student) {
            const id = student.dataset.toggleStudent;
            billForm.selected = billForm.selected.includes(id)
                ? billForm.selected.filter((x) => x !== id)
                : [...billForm.selected, id];
            renderParticipants();
            schedulePreview();
            return;
        }

        const weight = t.closest('[data-weight]');
        if (weight) {
            billForm.weights[weight.dataset.siswa] = Number(weight.dataset.weight);
            renderParticipants();
            schedulePreview();
            return;
        }

        const mode = t.closest('#bill-modal [data-mode]');
        if (mode) {
            billForm.mode = mode.dataset.mode;
            renderBillModeButtons();
            renderParticipants();
            schedulePreview();
            return;
        }

        const btn = t.closest('[data-action]');
        if (!btn) return;
        const card = btn.closest('[data-bill]');

        switch (btn.dataset.action) {
            case 'open-mobile-nav': openModal('mobile-nav'); break;
            case 'close-mobile-nav': closeModal($('#mobile-nav')); break;
            case 'close-modal': closeModal(btn.closest('.kas-overlay')); break;

            case 'role-bendahara': if (state.role !== 'bendahara') openPinModal(); break;
            case 'role-anggota': if (state.role !== 'anggota') setRole('anggota'); break;
            case 'open-pin': openPinModal(); break;

            case 'new-bill': openBillModal(null); break;
            case 'edit-bill': openBillModal(findBill(card.dataset.bill)); break;
            case 'toggle-bill': toggleBill(card); break;
            case 'delete-bill': {
                const bill = findBill(card.dataset.bill);
                confirmDialog({
                    title: 'Hapus tagihan ini?',
                    message: `Tagihan "${bill.namaPengeluaran}" (${bill.idTagihan}) beserta status pelunasannya akan dihapus dari database. Tindakan ini tidak bisa dibatalkan.`,
                    onOk: async () => {
                        await api(`/tagihan/${encodeURIComponent(bill.idTagihan)}`, { method: 'DELETE' });
                        await refresh();
                    },
                });
                break;
            }
            case 'toggle-paid':
                btn.disabled = true;
                jalankan(async () => {
                    await api(`/tagihan/${encodeURIComponent(card.dataset.bill)}/lunas/${encodeURIComponent(btn.dataset.siswa)}`, { method: 'POST' });
                    await refresh();
                });
                break;

            case 'wa-bill':
                jalankan(async () => {
                    const bill = findBill(card.dataset.bill);
                    const msg = await api(`/tagihan/${encodeURIComponent(bill.idTagihan)}/wa`);
                    showWa(`Broadcast WA · ${bill.namaPengeluaran}`, msg);
                });
                break;
            case 'wa-rekap':
                jalankan(async () => {
                    const msg = await api('/wa/rekap');
                    showWa('Broadcast WA · Rekap Kas Kelompok', msg);
                });
                break;
            case 'copy-wa':
                copyText(waText).then((ok) => {
                    if (!ok) return;
                    setCopyButton(true);
                    setTimeout(() => setCopyButton(false), 2000);
                });
                break;

            case 'copy-report':
                copyText(state.report.text).then((ok) => {
                    if (!ok) return;
                    btn.innerHTML = `${icon('check', 'w-3.5 h-3.5 text-emerald-700')}Tersalin`;
                    setTimeout(() => { btn.innerHTML = `${icon('copy', 'w-3.5 h-3.5')}Salin Teks`; }, 2000);
                });
                break;
            case 'backup-json':
                jalankan(async () => {
                    const res = await api('/backup', { raw: true });
                    downloadBlob(await res.blob(), 'patungan_kelas.json');
                });
                break;
            case 'restore-json': $('[data-input="restore-file"]')?.click(); break;
            case 'reset-data':
                confirmDialog({
                    title: 'Reset ke data contoh?',
                    message: 'Semua anggota, tagihan, dan audit log di database akan diganti dengan data contoh. Sebaiknya klik "Backup JSON" dulu.',
                    okLabel: 'Reset Data',
                    onOk: async () => {
                        await api('/reset', { method: 'POST' });
                        await refresh();
                        toast('Data contoh berhasil dipulihkan.');
                    },
                });
                break;

            case 'delete-member': {
                const s = state.data.siswaList.find((x) => x.id === btn.dataset.siswa);
                confirmDialog({
                    title: 'Hapus anggota?',
                    message: `${s.nama} (${s.npm}) akan dihapus dari daftar anggota kelompok.`,
                    onOk: async () => {
                        await api(`/siswa/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
                        await refresh();
                    },
                });
                break;
            }

            case 'select-all':
                billForm.selected = state.data.siswaList.map((s) => s.id);
                renderParticipants();
                schedulePreview();
                break;
            case 'select-none':
                billForm.selected = [];
                renderParticipants();
                schedulePreview();
                break;
        }
    }

    function onInput(e) {
        const t = e.target;
        if (t.matches('[data-input="bill-search"]')) {
            state.bills.search = t.value;
            renderBillList();
        } else if (t.matches('[data-input="member-search"]')) {
            const card = t.closest('[data-bill]');
            const bill = findBill(card.dataset.bill);
            state.bills.memberSearch[bill.idTagihan] = t.value;
            card.querySelector('[data-tbody]').innerHTML = billRows(bill);
        }
    }

    function onChange(e) {
        const t = e.target;
        if (t.matches('[data-input="select-member"]')) {
            state.selectedMemberId = t.value;
            rerenderSection();
        } else if (t.matches('[data-input="restore-file"]')) {
            const file = t.files?.[0];
            t.value = '';
            if (file) restoreFromFile(file);
        }
    }

    function onSubmit(e) {
        const f = e.target;
        if (f.id === 'pin-form') return submitPin(e);
        if (f.id === 'bill-form') return submitBill(e);
        if (f.id === 'member-form') return submitMember(e);
        if (f.id === 'settings-form') return submitSettings(e);
    }

    async function submitMember(e) {
        e.preventDefault();
        const f = e.target;
        const nama = f.nama.value.trim();
        const npm = f.npm.value.trim();
        if (!nama || !npm) {
            state.memberError = 'Nama dan NPM/NIM wajib diisi.';
            rerenderSection();
            return;
        }
        try {
            await api('/siswa', { method: 'POST', body: { nama, npm, peran: 'Anggota' } });
            state.memberError = '';
            await refresh();
        } catch (err) {
            state.memberError = err.message;
            rerenderSection();
            const form = $('#member-form');
            if (form) { form.nama.value = nama; form.npm.value = npm; }
        }
    }

    let settingsTimer = null;
    async function submitSettings(e) {
        e.preventDefault();
        const f = e.target;
        const saldo = Number(f.saldoAwalKas.value);
        if (Number.isNaN(saldo) || saldo < 0) {
            state.settingsMsg = { text: 'Saldo awal kas tidak boleh negatif.', error: true };
            rerenderSection();
            return;
        }
        const body = {
            namaKelompok: f.namaKelompok.value.trim() || 'Kas Kelompok',
            saldoAwalKas: saldo,
            pinBendahara: f.pinBendahara.value.trim() || '1234',
        };
        try {
            await api('/pengaturan', { method: 'PUT', body });
            // PIN baru dipakai untuk request berikutnya
            state.pin = body.pinBendahara;
            sessionStorage.setItem(PIN_KEY, state.pin);
            state.settingsMsg = { text: 'Pengaturan kas berhasil diperbarui.', error: false };
            await refresh();
        } catch (err) {
            state.settingsMsg = { text: err.message, error: true };
            rerenderSection();
        }
        clearTimeout(settingsTimer);
        settingsTimer = setTimeout(() => {
            state.settingsMsg = { text: '', error: false };
            if (state.section === 'laporan' && state.laporanTab === 'anggota') {
                const p = $('#settings-form p');
                if (p) p.remove();
            }
        }, 2500);
    }

    function restoreFromFile(file) {
        const reader = new FileReader();
        reader.onload = async () => {
            let parsed;
            try {
                parsed = JSON.parse(String(reader.result));
            } catch {
                return setReportFeedback('Gagal membaca file JSON.');
            }
            if (!Array.isArray(parsed?.siswaList) || !Array.isArray(parsed?.pengeluaranList)) {
                return setReportFeedback('Format file JSON tidak valid untuk KasKelompok.');
            }
            try {
                await api('/restore', { method: 'POST', body: parsed });
                await refresh();
                setReportFeedback('Data patungan_kelas.json berhasil dipulihkan.', 3000);
            } catch (err) {
                setReportFeedback(err.message);
            }
        };
        reader.readAsText(file);
    }

    function setReportFeedback(msg, hideAfter) {
        state.report.feedback = msg;
        rerenderSection();
        if (hideAfter) {
            setTimeout(() => {
                state.report.feedback = '';
                if (state.section === 'laporan') rerenderSection();
            }, hideAfter);
        }
    }

    // =====================================================================
    // Mulai
    // =====================================================================
    async function init() {
        hydrateIcons();
        bindEvents();

        const savedPin = sessionStorage.getItem(PIN_KEY);
        if (savedPin) {
            try {
                await api('/verifikasi-pin', { method: 'POST', body: { pin: savedPin } });
                state.pin = savedPin;
                state.role = 'bendahara';
            } catch {
                sessionStorage.removeItem(PIN_KEY);
            }
        }

        try {
            state.data = await api('/dashboard');
        } catch (err) {
            $('#section-root').innerHTML = `
            <div class="bg-white border border-slate-200 rounded-xl p-10 text-center">
                <div class="mx-auto w-10 h-10 rounded-full bg-red-50 text-red-600 flex items-center justify-center mb-3">${icon('circle-alert', 'w-5 h-5')}</div>
                <h3 class="text-base font-semibold text-slate-900">Gagal memuat data kas</h3>
                <p class="text-sm text-slate-500 mt-1 max-w-md mx-auto">${esc(err.message)}</p>
                <button type="button" onclick="location.reload()" class="mt-4 px-4 py-2 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors">Coba Lagi</button>
            </div>`;
            return;
        }

        state.selectedMemberId = state.data.siswaList[0]?.id ?? null;
        renderShell();
        updateNavIndicators(true);
        renderSection(true);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
