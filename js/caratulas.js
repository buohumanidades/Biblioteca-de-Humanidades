/**
 * Motor bajo demanda de búsqueda y caché persistente de carátulas de libros.
 * Prioridad por libro visible en pantalla:
 *   1. Carátula incrustada o presente en caratulas.json (0 ms)
 *   2. Caché persistente en localStorage + memoria (0 ms)
 *   3. Búsqueda multifuente bajo demanda (Open Library -> Google Books -> Crossref
 *      + cascada por ISBN en Open Library Covers, DNB/VLB y Amazon ISBN-10)
 *      con validación estricta de título/autor y carga real de imagen.
 */
(function (global) {
    'use strict';

    const STORAGE_KEY = 'buo_caratulas_cache_v3';
    const TTL_OK_MS = 30 * 24 * 60 * 60 * 1000;       // 30 días para portadas encontradas
    const TTL_MISS_MS = 7 * 24 * 60 * 60 * 1000;      // 7 días para no encontradas
    const MAX_CACHE_ITEMS = 2500;
    const MIN_CONF = 0.95;
    const MAX_CONCURRENCY = 3;

    const OPENLIBRARY_URL = 'https://openlibrary.org/search.json';
    const GOOGLE_BOOKS_URL = 'https://www.googleapis.com/books/v1/volumes';
    const CROSSREF_URL = 'https://api.crossref.org/works';

    const STOPWORDS = new Set([
        'de', 'la', 'el', 'en', 'los', 'las', 'del', 'y', 'a', 'por', 'para', 'con', 'una', 'un', 'unos', 'unas',
        'sobre', 'al', 'entre', 'hacia', 'desde', 'sin', 'su', 'sus', 'se', 'que', 'o', 'u', 'e', 'ni',
        'the', 'of', 'and', 'in', 'to', 'for', 'with', 'from', 'on', 'at', 'by', 'an', 'as',
        'le', 'les', 'du', 'des', 'et', 'ou', 'dans', 'sur', 'pour', 'par', 'aux',
        'der', 'die', 'das', 'und', 'von', 'zu', 'mit', 'im', 'ein', 'eine', 'dem', 'den',
        'il', 'lo', 'gli', 'di', 'da', 'che', 'per', 'nel', 'nella', 'dei', 'degli', 'delle'
    ]);
    const RE_GUIAS_SPAM = /\b(resumen|summary|study\s+guide|guia\s+de\s+lectura|guia\s+de\s+estudio|cuaderno\s+de\s+actividades|workbook|cliffnotes|sparknotes|bookrags|flashcards|coloring\s+book)\b/i;

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    // =========================================================================
    // NORMALIZACIÓN Y VALIDACIÓN ESTRICTA DE COINCIDENCIA
    // =========================================================================
    function aAscii(texto) {
        return String(texto || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x00-\x7f]/g, '');
    }

    function normalizarTexto(texto) {
        return aAscii(String(texto || '').toLowerCase()).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    }

    function normalizarCompacto(texto) {
        return normalizarTexto(texto).replace(/\s+/g, '');
    }

    function extraerAnio(texto) {
        const m = String(texto || '').match(/\b(1[4-9]\d{2}|20\d{2})\b/);
        return m ? m[1] : '';
    }

    function extraerApellidoClave(autor) {
        let a = String(autor || '').trim();
        if (!a) return '';
        a = a.replace(/\b\d{4}\s*-\s*(\d{4})?\b/g, ' ').replace(/\([^)]*\)/g, ' ');
        a = a.replace(/\b(ed\.?|eds\.?|dir\.?|coord\.?|comp\.?|tr\.?|trad\.?)\b/gi, ' ');
        a = a.replace(/\s+/g, ' ').replace(/^[ ,.;:\-]+|[ ,.;:\-]+$/g, '');
        if (!a) return '';
        let primer = a.includes(',') ? a.split(',')[0].trim() : a.split(/\s+/).slice(-1)[0];
        primer = primer.replace(/^(de la|de los|de las|de|del|van|von|di|da|du|le|la)\s+/i, '').trim();
        const limpio = normalizarTexto(primer);
        const toks = limpio.split(/\s+/).filter((w) => w.length >= 3);
        return toks[0] || limpio.replace(/\s+/g, '');
    }

    function obtenerClaves(libro) {
        if (global.BUOBuscador && typeof global.BUOBuscador.generarClavesCaratula === 'function') {
            return global.BUOBuscador.generarClavesCaratula(libro.titulo, libro.autor, libro.fecha);
        }
        const t = normalizarCompacto(libro.titulo).slice(0, 60);
        const a = extraerApellidoClave(libro.autor);
        const y = extraerAnio(libro.fecha);
        return { conAnio: t ? `${t}|${a}|${y}` : '', sinAnio: t ? `${t}|${a}` : '' };
    }

    function limpiarTituloParaBusqueda(titulo) {
        let t = String(titulo || '').replace(/[\r\n\t]+/g, ' ').replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
        if (t.includes('/')) {
            const partes = t.split(/\s*\/\s*/);
            const antes = (partes[0] || '').trim();
            const despues = (partes[1] || '').trim();
            if (antes.length >= 2 && !/^\d{2,4}\b/.test(despues)) t = antes;
        }
        return t.replace(/\s*[:;\/,\-–—]+\s*$/, '').trim();
    }

    function construirConsultaTitulo(tituloOrig) {
        const limpio = limpiarTituloParaBusqueda(tituloOrig);
        const principal = limpio.includes(':') && limpio.split(':')[0].trim().length >= 8
            ? limpio.split(':')[0].trim()
            : limpio;
        let toks = principal.replace(/[«»“”"'()\[\]{}¿?¡!.:;,_/\\|–—\-]+/g, ' ').split(/\s+/).filter(Boolean);
        const rawLen = String(tituloOrig || '').trim().length;
        if (rawLen >= 56 && rawLen <= 63 && toks.length > 3) {
            toks = toks.slice(0, -1);
        }
        return toks.slice(0, 9).join(' ').trim() || limpio;
    }

    function limpiarIsbn(raw) {
        const s = String(raw || '').toUpperCase().replace(/[^0-9X]/g, '');
        if (/^\d{13}$/.test(s) && (s.startsWith('978') || s.startsWith('979'))) return s;
        if (/^\d{9}[\dX]$/.test(s)) return s;
        return '';
    }

    function isbn13a10(isbn) {
        const s = limpiarIsbn(isbn);
        if (s.length === 10) return s;
        if (s.length !== 13 || !s.startsWith('978')) return '';
        const core = s.slice(3, 12);
        let sum = 0;
        for (let i = 0; i < 9; i++) sum += parseInt(core[i], 10) * (10 - i);
        const rem = (11 - (sum % 11)) % 11;
        return core + (rem === 10 ? 'X' : String(rem));
    }

    function normalizarUrlImagen(url) {
        let u = String(url || '').trim();
        if (!u) return '';
        if (u.startsWith('//')) u = 'https:' + u;
        if (u.startsWith('http://')) u = 'https://' + u.slice(7);
        if (u.includes('books.google.com/books/content')) {
            u = u.replace(/&edge=curl/gi, '');
        }
        return /^https:\/\//i.test(u) ? u : '';
    }

    function tokensSignificativos(texto) {
        return normalizarTexto(texto).split(' ').filter((w) => w.length >= 3 && !STOPWORDS.has(w));
    }

    function coincideAutor(autorCatalogo, autoresCand) {
        const ap = extraerApellidoClave(autorCatalogo);
        if (!ap || ap.length < 3) return { tieneAutorCat: false, tieneAutorCand: false, ok: false };
        const lista = Array.isArray(autoresCand) ? autoresCand : [autoresCand];
        const textoAut = normalizarTexto(lista.filter(Boolean).join(' '));
        if (!textoAut) return { tieneAutorCat: true, tieneAutorCand: false, ok: false };
        if (textoAut.includes(ap)) return { tieneAutorCat: true, tieneAutorCand: true, ok: true };
        const t1 = new Set(normalizarTexto(autorCatalogo).split(' ').filter((w) => w.length >= 3 && !STOPWORDS.has(w)));
        const t2 = new Set(textoAut.split(' ').filter((w) => w.length >= 3 && !STOPWORDS.has(w)));
        let inter = 0;
        for (const w of t1) if (t2.has(w)) inter++;
        const ratio = t1.size && t2.size ? inter / Math.min(t1.size, t2.size) : 0;
        return { tieneAutorCat: true, tieneAutorCand: true, ok: ratio >= 0.5 };
    }

    function evaluarCandidato(cand, libro) {
        const titCandRaw = String(cand.titulo || '').trim();
        if (!titCandRaw || titCandRaw.length < 2) return null;
        if (RE_GUIAS_SPAM.test(titCandRaw) && !RE_GUIAS_SPAM.test(libro.titulo)) return null;

        const titCatLimpio = limpiarTituloParaBusqueda(libro.titulo);
        const titCatMain = titCatLimpio.includes(':') && titCatLimpio.split(':')[0].trim().length >= 3
            ? titCatLimpio.split(':')[0].trim()
            : titCatLimpio;
        const titCandLimpio = limpiarTituloParaBusqueda(titCandRaw);
        const titCandMain = titCandLimpio.includes(':') && titCandLimpio.split(':')[0].trim().length >= 3
            ? titCandLimpio.split(':')[0].trim()
            : titCandLimpio;

        // Verificación obligatoria de autor si ambos tienen metadatos de autor
        const autCheck = coincideAutor(libro.autor, cand.autores);
        if (autCheck.tieneAutorCat && autCheck.tieneAutorCand && !autCheck.ok) {
            return null;
        }

        const catC = normalizarCompacto(titCatLimpio);
        const catMainC = normalizarCompacto(titCatMain);
        const candC = normalizarCompacto(titCandLimpio);
        const candMainC = normalizarCompacto(titCandMain);
        if (!catC || !candC) return null;

        let score = 0;
        const esTruncado = String(libro.titulo || '').trim().length >= 55;
        const prefLen = Math.min(catC.length, 40);
        if (candC === catC || candMainC === catMainC) {
            score = 0.96;
        } else if (catC.length >= 14 && (candC.startsWith(catC) || catC.startsWith(candC))) {
            score = 0.93;
        } else if (esTruncado && prefLen >= 22 && candC.startsWith(catC.slice(0, prefLen))) {
            score = 0.90;
        } else {
            const tCat = tokensSignificativos(titCatMain);
            const tCand = tokensSignificativos(titCandMain);
            if (!tCat.length || !tCand.length) return null;
            const setCand = new Set(tCand);
            const setCat = new Set(tCat);
            let hitsCat = 0;
            for (const w of tCat) {
                if (setCand.has(w)) hitsCat++;
                else if (w.length >= 4 && tCand.some((cw) => cw.startsWith(w) || w.startsWith(cw))) hitsCat += 0.85;
            }
            let hitsCand = 0;
            for (const w of tCand) {
                if (setCat.has(w)) hitsCand++;
                else if (w.length >= 4 && tCat.some((cw) => cw.startsWith(w) || w.startsWith(cw))) hitsCand += 0.85;
            }
            const recall = hitsCat / tCat.length;
            const precision = hitsCand / tCand.length;
            if (recall < 0.82 || precision < 0.75) return null;
            const f1 = (2 * recall * precision) / (recall + precision);
            score = 0.56 + f1 * 0.36;
        }

        if (autCheck.tieneAutorCat && !autCheck.tieneAutorCand) {
            const tCat = tokensSignificativos(titCatMain);
            if (tCat.length < 3 || score < 0.90) return null;
            score -= 0.04;
        } else if (autCheck.ok) {
            score += 0.08;
        }

        const a1 = extraerAnio(libro.fecha);
        const a2 = extraerAnio(cand.anio);
        let yearDiff = 99;
        if (a1) {
            if (!a2) return null;
            yearDiff = Math.abs(parseInt(a1, 10) - parseInt(a2, 10));
            if (yearDiff > 1) return null;
            score += yearDiff === 0 ? 0.05 : 0.02;
        } else if (a2) {
            yearDiff = 0;
        }

        const finalScore = Math.min(1.0, Number(score.toFixed(3)));
        if (finalScore < MIN_CONF) return null;

        return {
            score: finalScore,
            yearDiff,
            coverUrl: normalizarUrlImagen(cand.coverUrl || ''),
            isbns: (cand.isbns || []).map(limpiarIsbn).filter(Boolean)
        };
    }

    function verificarImagen(url, timeoutMs = 7000) {
        return new Promise((resolve) => {
            const clean = normalizarUrlImagen(url);
            if (!clean) { resolve(false); return; }
            const img = new Image();
            img.referrerPolicy = 'no-referrer';
            let done = false;
            const finish = (ok) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                img.onload = null;
                img.onerror = null;
                resolve(ok);
            };
            const timer = setTimeout(() => finish(false), timeoutMs);
            img.onload = () => finish((img.naturalWidth || 0) >= 45 && (img.naturalHeight || 0) >= 55);
            img.onerror = () => finish(false);
            img.src = clean;
        });
    }

    // =========================================================================
    // CACHÉ PERSISTENTE EN localStorage + MEMORIA
    // =========================================================================
    let cacheMemoria = null;
    let saveTimer = null;

    function cargarCacheLocal() {
        if (cacheMemoria) return cacheMemoria;
        cacheMemoria = new Map();
        try {
            const raw = global.localStorage && global.localStorage.getItem(STORAGE_KEY);
            if (raw) {
                const obj = JSON.parse(raw);
                const now = Date.now();
                if (obj && typeof obj === 'object') {
                    for (const [k, entry] of Object.entries(obj)) {
                        if (!entry || typeof entry !== 'object') continue;
                        const ttl = entry.u ? TTL_OK_MS : TTL_MISS_MS;
                        if (typeof entry.t === 'number' && (now - entry.t) < ttl) {
                            cacheMemoria.set(k, { u: entry.u || '', t: entry.t });
                        }
                    }
                }
            }
        } catch (_) {}
        return cacheMemoria;
    }

    function programarGuardadoCache() {
        if (saveTimer) return;
        saveTimer = setTimeout(() => {
            saveTimer = null;
            try {
                if (!global.localStorage || !cacheMemoria) return;
                // Limitar tamaño conservando los más recientes
                if (cacheMemoria.size > MAX_CACHE_ITEMS) {
                    const ordenados = Array.from(cacheMemoria.entries())
                        .sort((a, b) => (b[1].t || 0) - (a[1].t || 0))
                        .slice(0, MAX_CACHE_ITEMS);
                    cacheMemoria = new Map(ordenados);
                }
                const plano = {};
                for (const [k, v] of cacheMemoria.entries()) plano[k] = v;
                global.localStorage.setItem(STORAGE_KEY, JSON.stringify(plano));
            } catch (_) {
                // Si localStorage llena su cuota, recortar a la mitad y reintentar una vez
                try {
                    if (cacheMemoria && cacheMemoria.size > 400) {
                        const mitad = Array.from(cacheMemoria.entries())
                            .sort((a, b) => (b[1].t || 0) - (a[1].t || 0))
                            .slice(0, Math.floor(cacheMemoria.size / 2));
                        cacheMemoria = new Map(mitad);
                        const plano = {};
                        for (const [k, v] of cacheMemoria.entries()) plano[k] = v;
                        global.localStorage.setItem(STORAGE_KEY, JSON.stringify(plano));
                    }
                } catch (_) {}
            }
        }, 400);
    }

    function leerDeCache(libro) {
        const cache = cargarCacheLocal();
        const { conAnio, sinAnio } = obtenerClaves(libro);
        const anio = extraerAnio(libro && libro.fecha);
        if (anio) {
            if (conAnio && cache.has(conAnio)) {
                return { hit: true, url: cache.get(conAnio).u || '' };
            }
            const base = conAnio ? conAnio.slice(0, conAnio.lastIndexOf('|') + 1) : '';
            const anioNum = parseInt(anio, 10);
            if (base && Number.isFinite(anioNum)) {
                for (const delta of [-1, 1]) {
                    const kAlt = `${base}${anioNum + delta}`;
                    if (cache.has(kAlt) && cache.get(kAlt).u) {
                        return { hit: true, url: cache.get(kAlt).u };
                    }
                }
            }
            return { hit: false, url: '' };
        }
        if (sinAnio && cache.has(sinAnio)) {
            const val = cache.get(sinAnio);
            if (val.u) return { hit: true, url: val.u };
        }
        return { hit: false, url: '' };
    }

    function guardarEnCache(libro, url) {
        const cache = cargarCacheLocal();
        const { conAnio, sinAnio } = obtenerClaves(libro);
        const anio = extraerAnio(libro && libro.fecha);
        const now = Date.now();
        const limpia = normalizarUrlImagen(url);
        if (conAnio) cache.set(conAnio, { u: limpia, t: now });
        // Solo guardamos bajo clave sin año cuando el libro no tiene fecha en el catálogo
        if (!anio && limpia && sinAnio) cache.set(sinAnio, { u: limpia, t: now });
        programarGuardadoCache();
    }

    // =========================================================================
    // CLIENTE HTTP MULTIFUENTE CON BACKOFF EN GOOGLE BOOKS 429
    // =========================================================================
    let googleBackoffUntil = 0;

    async function fetchJsonSeguro(url, timeoutMs = 8000) {
        const isGoogle = url.includes('googleapis.com');
        if (isGoogle && Date.now() < googleBackoffUntil) return null;
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
        try {
            const resp = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
            if (resp.status === 429 && isGoogle) {
                googleBackoffUntil = Date.now() + 20000;
                return null;
            }
            if (!resp.ok) return null;
            return await resp.json();
        } catch (_) {
            return null;
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    async function probarIsbns(isbns) {
        const unicos = Array.from(new Set((isbns || []).map(limpiarIsbn).filter(Boolean))).slice(0, 4);
        for (const isbn of unicos) {
            const olUrl = `https://covers.openlibrary.org/b/isbn/${isbn}-M.jpg?default=false`;
            if (await verificarImagen(olUrl)) return olUrl;

            const dnbUrl = `https://portal.dnb.de/opac/mvb/cover?isbn=${isbn}`;
            if (await verificarImagen(dnbUrl)) return dnbUrl;

            const isbn10 = isbn13a10(isbn);
            if (isbn10) {
                const amzUrl = `https://images-na.ssl-images-amazon.com/images/P/${isbn10}.01.LZZZZZZZ.jpg`;
                if (await verificarImagen(amzUrl)) return amzUrl;
            }
        }
        return '';
    }

    async function buscarEnOpenLibrary(libro, consulta) {
        const ap = extraerApellidoClave(libro.autor);
        const p = new URLSearchParams({
            title: consulta,
            limit: '8',
            fields: 'title,subtitle,author_name,first_publish_year,cover_i,isbn,editions,editions.title,editions.publish_year,editions.cover_i,editions.isbn'
        });
        if (ap) p.set('author', ap);
        const data = await fetchJsonSeguro(`${OPENLIBRARY_URL}?${p.toString()}`);
        if (!data || !Array.isArray(data.docs)) return { url: '', isbns: [] };

        const validados = [];
        for (const d of data.docs) {
            const titObra = d.subtitle ? `${d.title || ''} : ${d.subtitle}` : (d.title || '');
            const eds = d.editions && Array.isArray(d.editions.docs) ? d.editions.docs : [];
            for (const ed of eds) {
                const edYears = Array.isArray(ed.publish_year) ? ed.publish_year : (ed.publish_year ? [ed.publish_year] : []);
                for (const yr of edYears) {
                    const coverUrlEd = ed.cover_i ? `https://covers.openlibrary.org/b/id/${ed.cover_i}-M.jpg?default=false` : '';
                    const evEd = evaluarCandidato({
                        titulo: ed.title || titObra,
                        autores: d.author_name || [],
                        anio: String(yr || ''),
                        coverUrl: coverUrlEd,
                        isbns: Array.isArray(ed.isbn) ? ed.isbn.slice(0, 5) : []
                    }, libro);
                    if (evEd) validados.push(evEd);
                }
            }

            const coverUrl = d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg?default=false` : '';
            const ev = evaluarCandidato({
                titulo: titObra,
                autores: d.author_name || [],
                anio: String(d.first_publish_year || ''),
                coverUrl,
                isbns: Array.isArray(d.isbn) ? d.isbn.slice(0, 5) : []
            }, libro);
            if (ev) validados.push(ev);
        }
        validados.sort((a, b) =>
            (Number(Boolean(b.coverUrl)) - Number(Boolean(a.coverUrl))) ||
            ((a.yearDiff ?? 99) - (b.yearDiff ?? 99)) ||
            (b.score - a.score)
        );

        const isbns = [];
        for (const v of validados) {
            if (v.coverUrl && await verificarImagen(v.coverUrl)) {
                return { url: v.coverUrl, isbns };
            }
            isbns.push(...v.isbns);
        }
        return { url: '', isbns };
    }

    async function buscarEnGoogleBooks(libro, consulta) {
        const ap = extraerApellidoClave(libro.autor);
        const cleanQ = String(consulta || '').replace(/["\\]/g, ' ').trim();
        const q = `intitle:"${cleanQ}"` + (ap ? ` inauthor:${ap}` : '');
        const p = new URLSearchParams({
            q,
            maxResults: '15',
            printType: 'books',
            fields: 'items(volumeInfo(title,subtitle,authors,publishedDate,imageLinks,industryIdentifiers))'
        });
        const data = await fetchJsonSeguro(`${GOOGLE_BOOKS_URL}?${p.toString()}`);
        if (!data || !Array.isArray(data.items)) return { url: '', isbns: [] };

        const validados = [];
        for (const it of data.items) {
            const v = it.volumeInfo || {};
            const tit = v.subtitle ? `${v.title || ''} : ${v.subtitle}` : (v.title || '');
            const links = v.imageLinks || {};
            const coverUrl = links.thumbnail || links.smallThumbnail || '';
            const isbns = (v.industryIdentifiers || [])
                .filter((x) => x && (x.type === 'ISBN_13' || x.type === 'ISBN_10'))
                .map((x) => x.identifier);
            const ev = evaluarCandidato({
                titulo: tit,
                autores: v.authors || [],
                anio: v.publishedDate || '',
                coverUrl,
                isbns
            }, libro);
            if (ev) validados.push(ev);
        }
        validados.sort((a, b) =>
            (Number(Boolean(b.coverUrl)) - Number(Boolean(a.coverUrl))) ||
            ((a.yearDiff ?? 99) - (b.yearDiff ?? 99)) ||
            (b.score - a.score)
        );

        const isbns = [];
        for (const v of validados) {
            if (v.coverUrl && await verificarImagen(v.coverUrl)) {
                return { url: v.coverUrl, isbns };
            }
            isbns.push(...v.isbns);
        }
        return { url: '', isbns };
    }

    async function buscarEnCrossref(libro, consulta) {
        const ap = extraerApellidoClave(libro.autor);
        const p = new URLSearchParams({
            'query.title': consulta,
            filter: 'type:book,type:monograph,type:edited-book',
            rows: '8',
            select: 'title,author,issued,ISBN'
        });
        if (ap) p.set('query.author', ap);
        const data = await fetchJsonSeguro(`${CROSSREF_URL}?${p.toString()}`);
        const items = (data && data.message && data.message.items) || [];
        const validados = [];
        for (const item of items) {
            const tit = Array.isArray(item.title) ? (item.title[0] || '') : '';
            const autores = (item.author || []).map((a) => [a.given, a.family].filter(Boolean).join(' '));
            const anio = item.issued && item.issued['date-parts'] && item.issued['date-parts'][0]
                ? String(item.issued['date-parts'][0][0] || '')
                : '';
            const ev = evaluarCandidato({
                titulo: tit,
                autores,
                anio,
                coverUrl: '',
                isbns: Array.isArray(item.ISBN) ? item.ISBN : []
            }, libro);
            if (ev && ev.isbns.length) validados.push(ev);
        }
        validados.sort((a, b) => ((a.yearDiff ?? 99) - (b.yearDiff ?? 99)) || (b.score - a.score));
        const isbns = [];
        for (const v of validados) isbns.push(...v.isbns);
        return { url: '', isbns };
    }

    async function buscarCaratulaOnline(libro) {
        const consulta = construirConsultaTitulo(libro.titulo);
        if (!consulta || consulta.length < 2) return '';

        const isbnsAcumulados = [];

        // 1. Open Library (rápida y sin límites estrictos)
        const ol = await buscarEnOpenLibrary(libro, consulta);
        if (ol.url) return ol.url;
        if (ol.isbns.length) {
            const porIsbnOl = await probarIsbns(ol.isbns);
            if (porIsbnOl) return porIsbnOl;
            isbnsAcumulados.push(...ol.isbns);
        }

        // 2. Google Books (gran cobertura en español y editoriales comerciales)
        const gb = await buscarEnGoogleBooks(libro, consulta);
        if (gb.url) return gb.url;
        if (gb.isbns.length) {
            const nuevos = gb.isbns.filter((x) => !isbnsAcumulados.includes(x));
            const porIsbnGb = await probarIsbns(nuevos);
            if (porIsbnGb) return porIsbnGb;
            isbnsAcumulados.push(...nuevos);
        }

        // 3. Crossref (monografías universitarias -> ISBN -> portadas DNB/OL/Amazon)
        const cr = await buscarEnCrossref(libro, consulta);
        if (cr.isbns.length) {
            const nuevos = cr.isbns.filter((x) => !isbnsAcumulados.includes(x));
            const porIsbnCr = await probarIsbns(nuevos);
            if (porIsbnCr) return porIsbnCr;
        }

        return '';
    }

    // =========================================================================
    // COLA CONCURRENTE + OBSERVADOR DE VISIBILIDAD (LAZY ON-DEMAND)
    // =========================================================================
    const enVuelo = new Map();
    const cola = [];
    let activos = 0;
    let generacion = 0;
    let observer = null;
    const pendientesPorElemento = new WeakMap();

    function procesarCola() {
        while (activos < MAX_CONCURRENCY && cola.length > 0) {
            const tarea = cola.shift();
            if (!tarea || tarea.gen !== generacion) continue;
            activos++;
            resolverParaLibro(tarea.libro)
                .then((url) => {
                    if (tarea.gen === generacion && url) {
                        tarea.onFound(url);
                    }
                })
                .catch(() => {})
                .finally(() => {
                    activos--;
                    procesarCola();
                });
        }
    }

    function resolverParaLibro(libro) {
        const cached = leerDeCache(libro);
        if (cached.hit) return Promise.resolve(cached.url);

        const { conAnio, sinAnio } = obtenerClaves(libro);
        const claveVuelo = conAnio || sinAnio;
        if (!claveVuelo) return Promise.resolve('');
        if (enVuelo.has(claveVuelo)) return enVuelo.get(claveVuelo);

        const promesa = buscarCaratulaOnline(libro)
            .then((url) => {
                guardarEnCache(libro, url);
                return url;
            })
            .catch(() => '')
            .finally(() => {
                enVuelo.delete(claveVuelo);
            });

        enVuelo.set(claveVuelo, promesa);
        return promesa;
    }

    function obtenerObserver() {
        if (observer || typeof IntersectionObserver === 'undefined') return observer;
        observer = new IntersectionObserver((entries) => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                const el = entry.target;
                observer.unobserve(el);
                const info = pendientesPorElemento.get(el);
                if (!info || info.gen !== generacion) continue;
                pendientesPorElemento.delete(el);
                cola.push(info);
                procesarCola();
            }
        }, { rootMargin: '240px 0px', threshold: 0.01 });
        return observer;
    }

    function cancelarPendientes() {
        generacion++;
        cola.length = 0;
        if (observer) {
            observer.disconnect();
        }
    }

    /**
     * Comprueba primero caché instantánea (localStorage/memoria) y, si no está,
     * programa la búsqueda bajo demanda en cuanto la tarjeta sea visible.
     */
    function consultarCacheInstantanea(libro) {
        const cached = leerDeCache(libro);
        return cached.hit ? cached.url : '';
    }

    function programarBusquedaTarjeta(elemento, libro, onFound) {
        if (!elemento || !libro || typeof onFound !== 'function') return;
        const cached = leerDeCache(libro);
        if (cached.hit) {
            if (cached.url) onFound(cached.url);
            return;
        }
        const info = { libro, onFound, gen: generacion };
        const obs = obtenerObserver();
        if (obs) {
            pendientesPorElemento.set(elemento, info);
            obs.observe(elemento);
        } else {
            cola.push(info);
            procesarCola();
        }
    }

    /**
     * Utilidad opcional para exportar las carátulas acumuladas en caché del navegador
     * combinadas con un mapa base (caratulas.json) en el mismo formato listo para subir.
     */
    function exportarCacheJson(mapaBase = null) {
        const porObra = {};
        if (mapaBase && mapaBase.porObra instanceof Map) {
            for (const [k, v] of mapaBase.porObra.entries()) {
                if (k && v) porObra[k] = v;
            }
        }
        const cache = cargarCacheLocal();
        for (const [k, entry] of cache.entries()) {
            if (k && entry && entry.u && k.split('|').length === 3) {
                porObra[k] = entry.u;
            }
        }
        return {
            version: 1,
            actualizado: new Date().toISOString(),
            total: Object.keys(porObra).length,
            porObra
        };
    }

    global.BUOCaratulas = {
        consultarCacheInstantanea,
        programarBusquedaTarjeta,
        cancelarPendientes,
        resolverParaLibro,
        exportarCacheJson
    };
})(window);
