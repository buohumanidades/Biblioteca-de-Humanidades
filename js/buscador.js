/**
 * Motor compartido de carga de catálogo y búsqueda secuencial en 4 niveles.
 */
(function (global) {
    'use strict';

    const cacheCatalogo = new Map();
    const cacheCaratulas = new Map();

    function sanitizarUrlCaratula(url) {
        const s = String(url || '').trim();
        if (!s) return '';
        if (/^https?:\/\//i.test(s)) return s;
        if (/^[a-zA-Z0-9._\/-]+$/.test(s) && !s.includes('..')) return s;
        return '';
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
        const limpio = String(primer)
            .normalize('NFKD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, ' ')
            .trim();
        const toks = limpio.split(/\s+/).filter(w => w.length >= 3);
        return toks[0] || limpio.replace(/\s+/g, '');
    }

    function extraerAnioClave(fecha) {
        const m = String(fecha || '').match(/\b(1[4-9]\d{2}|20\d{2})\b/);
        return m ? m[1] : '';
    }

    function normalizarTituloClave(titulo) {
        let t = String(titulo || '').trim();
        if (t.includes('/')) {
            const partes = t.split(/\s*\/\s*/);
            const antes = (partes[0] || '').trim();
            const despues = (partes[1] || '').trim();
            if (antes.length >= 12 && !/^\d{2,4}\b/.test(despues)) {
                t = antes;
            }
        }
        return t
            .normalize('NFKD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]/g, '')
            .slice(0, 60);
    }

    function generarClavesCaratula(titulo, autor, fecha) {
        const t = normalizarTituloClave(titulo);
        if (!t) return { conAnio: '', sinAnio: '' };
        const a = extraerApellidoClave(autor);
        const y = extraerAnioClave(fecha);
        return {
            conAnio: `${t}|${a}|${y}`,
            sinAnio: `${t}|${a}`
        };
    }

    function normalizarRegistroLibro(item) {
        const { limpiarTexto } = global.BUOUtils;
        let autor, titulo, fecha, signatura, ejemplares, caratula;
        if (Array.isArray(item)) {
            autor = String(item[0] || '').trim();
            titulo = String(item[1] || '').trim();
            fecha = String(item[2] || '').trim();
            signatura = String(item[3] || '').trim();
            ejemplares = Math.max(1, parseInt(item[4], 10) || 1);
            caratula = sanitizarUrlCaratula(item[5] || '');
        } else {
            autor = String(item.autor || item.Autor || item.AUTOR || '').trim();
            titulo = String(item.titulo || item.Titulo || item.TITULO || '').trim();
            fecha = String(item.fecha || item.Fecha || item.FECHA || '').trim();
            signatura = String(item.signatura || item.Signatura || item.SIGNATURA || '').trim();
            ejemplares = Math.max(1, parseInt(item.ejemplares || item.Ejemplares, 10) || 1);
            caratula = sanitizarUrlCaratula(item.caratula || item.Caratula || item.portada || item.Portada || '');
        }
        const _aNorm = limpiarTexto(autor);
        const _tNorm = limpiarTexto(titulo);
        const _sNorm = limpiarTexto(signatura);
        return {
            autor,
            titulo,
            fecha,
            signatura,
            ejemplares,
            caratula,
            _aNorm,
            _tNorm,
            _sNorm,
            _aPad: _aNorm ? ` ${_aNorm} ` : ' ',
            _tPad: _tNorm ? ` ${_tNorm} ` : ' '
        };
    }

    function agruparConEjemplares(lista) {
        const mapa = new Map();
        for (const item of lista) {
            const sigKey = String(item.signatura || '').trim().toUpperCase();
            const titKey = item._tNorm || String(item.titulo || '').trim().toLowerCase();
            const idUnico = sigKey + '|' + titKey;
            const cant = Math.max(1, parseInt(item.ejemplares, 10) || 1);
            if (!mapa.has(idUnico)) {
                mapa.set(idUnico, { ...item, ejemplares: cant });
            } else {
                const existente = mapa.get(idUnico);
                existente.ejemplares += cant;
                if (!existente.fecha && item.fecha) existente.fecha = item.fecha;
                if ((!existente.autor || existente.autor === 'Sin autor') && item.autor) existente.autor = item.autor;
                if (!existente.caratula && item.caratula) existente.caratula = item.caratula;
            }
        }
        return Array.from(mapa.values());
    }

    async function cargarMapaCaratulas(basePath = '') {
        if (cacheCaratulas.has(basePath)) return cacheCaratulas.get(basePath);

        const promesa = (async () => {
            const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const timer = ctrl ? setTimeout(() => ctrl.abort(), 6000) : null;
            try {
                const res = await fetch(`${basePath}caratulas.json`, ctrl ? { signal: ctrl.signal } : undefined);
                if (timer) clearTimeout(timer);
                if (!res.ok) return null;
                const data = await res.json();
                const porObra = new Map();
                const porObraSinAnio = new Map();

                const registrar = (clave, url) => {
                    const limpia = sanitizarUrlCaratula(url);
                    if (!clave || !limpia) return;
                    porObra.set(clave, limpia);
                    const partes = clave.split('|');
                    if (partes.length >= 2) {
                        const kSinAnio = `${partes[0]}|${partes[1]}`;
                        if (!porObraSinAnio.has(kSinAnio)) {
                            porObraSinAnio.set(kSinAnio, limpia);
                        }
                    }
                };

                if (data && typeof data === 'object' && !Array.isArray(data)) {
                    const mapaBruto = (data.porObra && typeof data.porObra === 'object') ? data.porObra : data;
                    for (const [k, v] of Object.entries(mapaBruto)) {
                        if (typeof v === 'string') {
                            registrar(k, v);
                        } else if (v && typeof v === 'object' && typeof v.url === 'string') {
                            registrar(k, v.url);
                        }
                    }
                } else if (Array.isArray(data)) {
                    for (const item of data) {
                        if (!item || typeof item !== 'object') continue;
                        const url = item.caratula || item.url || item.portada || '';
                        if (!url) continue;
                        if (item.clave) {
                            registrar(item.clave, url);
                        } else if (item.titulo) {
                            const { conAnio } = generarClavesCaratula(item.titulo, item.autor || item.Autor || '', item.fecha || '');
                            registrar(conAnio, url);
                        }
                    }
                }

                return porObra.size > 0 ? { porObra, porObraSinAnio } : null;
            } catch (e) {
                return null;
            } finally {
                if (timer) clearTimeout(timer);
            }
        })();

        cacheCaratulas.set(basePath, promesa);
        return promesa;
    }

    function resolverCaratulaLibro(mapaCaratulas, libro) {
        if (!libro) return '';
        const directa = sanitizarUrlCaratula(libro.caratula || libro.portada || '');
        if (directa) return directa;
        if (!mapaCaratulas || !mapaCaratulas.porObra) return '';
        const { conAnio, sinAnio } = generarClavesCaratula(libro.titulo, libro.autor, libro.fecha);
        const anio = extraerAnioClave(libro.fecha);
        if (anio) {
            if (conAnio && mapaCaratulas.porObra.has(conAnio)) {
                return mapaCaratulas.porObra.get(conAnio);
            }
            const anioNum = parseInt(anio, 10);
            const t = normalizarTituloClave(libro.titulo);
            const a = extraerApellidoClave(libro.autor);
            if (t && Number.isFinite(anioNum)) {
                for (const delta of [-1, 1]) {
                    const kAlt = `${t}|${a}|${anioNum + delta}`;
                    if (mapaCaratulas.porObra.has(kAlt)) {
                        return mapaCaratulas.porObra.get(kAlt);
                    }
                }
            }
            return '';
        }
        if (sinAnio && mapaCaratulas.porObraSinAnio && mapaCaratulas.porObraSinAnio.has(sinAnio)) {
            return mapaCaratulas.porObraSinAnio.get(sinAnio);
        }
        return '';
    }

    async function cargarCatalogoLibros(basePath = '') {
        if (cacheCatalogo.has(basePath)) return cacheCatalogo.get(basePath);

        const promesa = (async () => {
            let rutas = ['libros1.json', 'libros2.json', 'libros3.json'];
            try {
                const manRes = await fetch(`${basePath}manifest.json`);
                if (manRes.ok) {
                    const manifest = await manRes.json();
                    if (Array.isArray(manifest.libros) && manifest.libros.length > 0) {
                        rutas = manifest.libros;
                    }
                }
            } catch (e) {}

            const respuestas = await Promise.all(
                rutas.map(ruta =>
                    fetch(`${basePath}${ruta}`)
                        .then(r => (r.ok ? r.json() : []))
                        .catch(() => [])
                )
            );

            const todos = [];
            for (const datos of respuestas) {
                let lista = [];
                if (Array.isArray(datos)) {
                    lista = datos;
                } else if (typeof datos === 'object' && datos !== null) {
                    const arrayProp = Object.values(datos).find(val => Array.isArray(val));
                    if (arrayProp) lista = arrayProp;
                }
                for (const item of lista) {
                    const reg = normalizarRegistroLibro(item);
                    if (!reg.signatura.toUpperCase().startsWith('EXP')) {
                        todos.push(reg);
                    }
                }
            }
            Object.defineProperty(todos, '_buoPreNormalizado', {
                value: true,
                enumerable: false
            });
            return todos;
        })();

        cacheCatalogo.set(basePath, promesa);
        return promesa;
    }

    function contieneFraseConLimites(textoNorm, fraseNorm) {
        if (!textoNorm || !fraseNorm) return false;
        return (' ' + textoNorm + ' ').includes(' ' + fraseNorm + ' ');
    }

    function contienePalabraExacta(pad, kw) {
        return Boolean(pad && kw) && pad.includes(` ${kw} `);
    }

    function contieneInicioPalabra(pad, kw) {
        return Boolean(pad && kw) && pad.includes(` ${kw}`);
    }

    function coincideApellidoAutor(autorOrig, aNorm, terms) {
        if (!aNorm || !terms || terms.length === 0) return false;
        const apellido = extraerApellidoClave(autorOrig);
        return terms.some(kw =>
            (apellido && apellido === kw) ||
            aNorm === kw ||
            aNorm.startsWith(`${kw} `)
        );
    }

    function evaluarCruceAutorTitulo(aPad, tPad, terms, permitirPrefijoAutor = false) {
        if (!terms || terms.length < 2) return null;
        let enAutor = 0;
        let enTitulo = 0;
        let soloAutor = 0;
        let soloTitulo = 0;
        for (let i = 0; i < terms.length; i++) {
            const kw = terms[i];
            const a = permitirPrefijoAutor
                ? contieneInicioPalabra(aPad, kw)
                : contienePalabraExacta(aPad, kw);
            const t = contieneInicioPalabra(tPad, kw);
            if (!a && !t) return null;
            if (a) enAutor++;
            if (t) enTitulo++;
            if (a && !t) soloAutor++;
            if (t && !a) soloTitulo++;
        }
        if (enAutor > 0 && enTitulo > 0 && (soloAutor > 0 || soloTitulo > 0)) {
            return { enAutor, enTitulo, soloAutor, soloTitulo };
        }
        return null;
    }

    function extraerTituloSinBarraNorm(titulo, limpiarTexto) {
        let t = String(titulo || '').trim();
        if (t.includes('/')) {
            const partes = t.split(/\s*\/\s*/);
            const antes = (partes[0] || '').trim();
            const despues = (partes[1] || '').trim();
            if (antes.length >= 2 && !/^\d{2,4}\b/.test(despues)) {
                t = antes;
            }
        }
        return limpiarTexto(t);
    }

    function extraerTituloPrincipalNorm(titulo, limpiarTexto) {
        let t = String(titulo || '').trim();
        if (t.includes('/')) {
            const partes = t.split(/\s*\/\s*/);
            const antes = (partes[0] || '').trim();
            const despues = (partes[1] || '').trim();
            if (antes.length >= 2 && !/^\d{2,4}\b/.test(despues)) {
                t = antes;
            }
        }
        if (t.includes(':')) {
            const antes = t.split(':')[0].trim();
            if (antes.length >= 2) t = antes;
        }
        return limpiarTexto(t);
    }

    function calcularCoincidenciaLibro(libro, queryNorm, keywords, tipoBusqueda) {
        const { limpiarTexto } = global.BUOUtils;
        const tNorm = libro._tNorm || limpiarTexto(libro.titulo);
        const sNorm = libro._sNorm || limpiarTexto(libro.signatura);
        const aNorm = libro._aNorm || limpiarTexto(libro.autor);
        const aPad = libro._aPad || (aNorm ? ` ${aNorm} ` : ' ');
        const tPad = libro._tPad || (tNorm ? ` ${tNorm} ` : ' ');
        const tSinBarra = extraerTituloSinBarraNorm(libro.titulo, limpiarTexto) || tNorm;
        const tMain = extraerTituloPrincipalNorm(libro.titulo, limpiarTexto) || tSinBarra;

        if (tipoBusqueda === 'signatura') {
            if (sNorm === queryNorm) {
                return { esCoincidenciaExacta: true, porcentajeCoincidencia: 100, tierCoincidencia: 5 };
            }
            const pctSig = Math.min(99, Math.max(1, Math.round((queryNorm.length / Math.max(1, sNorm.length)) * 100)));
            const tierSig = sNorm.startsWith(queryNorm) ? 4 : 3;
            return { esCoincidenciaExacta: false, porcentajeCoincidencia: pctSig, tierCoincidencia: tierSig };
        }

        // 1. Coincidencia EXACTA de título (100 %)
        if (tNorm === queryNorm || tSinBarra === queryNorm) {
            return { esCoincidenciaExacta: true, porcentajeCoincidencia: 100, tierCoincidencia: 5 };
        }

        const qCompactLen = queryNorm.replace(/\s+/g, '').length;
        const tCompactLen = Math.max(1, tSinBarra.replace(/\s+/g, '').length);
        const ratioFrase = Math.min(99, Math.max(1, Math.round((qCompactLen / tCompactLen) * 100)));

        const kws = Array.isArray(keywords) && keywords.length > 0
            ? keywords
            : queryNorm.split(/\s+/).filter(Boolean);

        // 2. Coincidencia cruzada Autor + Título (p. ej. "fenomenología de Hegel")
        const cruceExacto = evaluarCruceAutorTitulo(aPad, tPad, kws, false);
        const cruceParcial = !cruceExacto ? evaluarCruceAutorTitulo(aPad, tPad, kws, true) : null;
        if (cruceExacto || cruceParcial) {
            const titKws = kws.filter(kw => !(cruceExacto ? contienePalabraExacta(aPad, kw) : contieneInicioPalabra(aPad, kw)));
            const kwsEnTitulo = titKws.length > 0 ? titKws : kws.filter(kw => contieneInicioPalabra(tPad, kw));
            const titChars = kwsEnTitulo.reduce((sum, kw) => sum + kw.length, 0);
            const titRatio = Math.min(1, titChars / tCompactLen);
            const empiezaTit = kwsEnTitulo.some(kw => tSinBarra.startsWith(kw));
            const esApellidoAutor = coincideApellidoAutor(libro.autor, aNorm, kws);
            if (esApellidoAutor) {
                const base = cruceExacto ? 72 : 66;
                const pct = Math.min(97, Math.round(base + titRatio * 21 + (empiezaTit ? 4 : 0)));
                return { esCoincidenciaExacta: false, porcentajeCoincidencia: pct, tierCoincidencia: empiezaTit ? 4 : 3 };
            }
            // Autor institucional o secundario sin coincidencia de apellido principal:
            // si el título contiene la frase exacta, dejar que puntúe por frase en título.
            if (!contieneFraseConLimites(tSinBarra, queryNorm)) {
                const pctInst = Math.min(58, Math.max(20, Math.round(22 + titRatio * 34)));
                return { esCoincidenciaExacta: false, porcentajeCoincidencia: pctInst, tierCoincidencia: 1 };
            }
        }

        // 3. Título principal exacto (antes de ':')
        if (tMain === queryNorm) {
            return { esCoincidenciaExacta: false, porcentajeCoincidencia: Math.max(ratioFrase, 65), tierCoincidencia: 4 };
        }

        // 4. El título empieza por la frase/palabra exacta con límite de palabra
        if (tSinBarra.startsWith(queryNorm + ' ')) {
            return { esCoincidenciaExacta: false, porcentajeCoincidencia: Math.min(98, ratioFrase), tierCoincidencia: 3 };
        }

        // 5. Coincidencia exacta de todas las palabras en Autor (p. ej. "Hegel", "Federico García Lorca")
        if (aNorm && kws.length > 0 && kws.every(kw => contienePalabraExacta(aPad, kw))) {
            const esApellidoAutor = coincideApellidoAutor(libro.autor, aNorm, kws);
            if (esApellidoAutor) {
                return { esCoincidenciaExacta: false, porcentajeCoincidencia: 85, tierCoincidencia: 3 };
            }
            if (!contieneFraseConLimites(tSinBarra, queryNorm)) {
                return { esCoincidenciaExacta: false, porcentajeCoincidencia: 55, tierCoincidencia: 1 };
            }
        }

        // 6. El título contiene la frase/palabra exacta con límites de palabra
        if (contieneFraseConLimites(tSinBarra, queryNorm)) {
            return { esCoincidenciaExacta: false, porcentajeCoincidencia: Math.min(95, ratioFrase), tierCoincidencia: 2 };
        }

        // 7. Todas las palabras clave aparecen en el título
        if (kws.length > 0 && kws.every(kw => contieneFraseConLimites(tSinBarra, kw))) {
            const kwChars = kws.reduce((sum, kw) => sum + kw.length, 0);
            const pctKw = Math.min(92, Math.max(1, Math.round((kwChars / tCompactLen) * 100)));
            return { esCoincidenciaExacta: false, porcentajeCoincidencia: pctKw, tierCoincidencia: 2 };
        }

        if (kws.length > 0 && kws.every(kw => contieneInicioPalabra(tPad, kw))) {
            const kwChars = kws.reduce((sum, kw) => sum + kw.length, 0);
            const pctPref = Math.min(82, Math.max(1, Math.round((kwChars / tCompactLen) * 100)));
            return { esCoincidenciaExacta: false, porcentajeCoincidencia: pctPref, tierCoincidencia: 1 };
        }

        if (kws.length > 0 && kws.every(kw => tSinBarra.includes(kw))) {
            const kwChars = kws.reduce((sum, kw) => sum + kw.length, 0);
            const pctSub = Math.min(75, Math.max(1, Math.round((kwChars / tCompactLen) * 100)));
            return { esCoincidenciaExacta: false, porcentajeCoincidencia: pctSub, tierCoincidencia: 1 };
        }

        // 8. Subcadena directa en título o coincidencia parcial por Autor
        if (tSinBarra.includes(queryNorm)) {
            return { esCoincidenciaExacta: false, porcentajeCoincidencia: Math.min(60, ratioFrase), tierCoincidencia: 1 };
        }

        if (aNorm && kws.some(kw => aNorm.includes(kw))) {
            const hitsTit = kws.filter(kw => tSinBarra.includes(kw)).reduce((sum, kw) => sum + kw.length, 0);
            const hitsAut = kws.filter(kw => aNorm.includes(kw)).reduce((sum, kw) => sum + kw.length, 0);
            const pctAut = Math.min(85, Math.max(10, Math.round(((hitsTit + hitsAut) / Math.max(1, tCompactLen + aNorm.replace(/\s+/g, '').length)) * 100)));
            return { esCoincidenciaExacta: false, porcentajeCoincidencia: pctAut, tierCoincidencia: 0 };
        }

        return { esCoincidenciaExacta: false, porcentajeCoincidencia: 1, tierCoincidencia: 0 };
    }

    function compararPorRelevancia(a, b) {
        if (Boolean(b.esCoincidenciaExacta) !== Boolean(a.esCoincidenciaExacta)) {
            return b.esCoincidenciaExacta ? 1 : -1;
        }
        if ((b.porcentajeCoincidencia || 0) !== (a.porcentajeCoincidencia || 0)) {
            return (b.porcentajeCoincidencia || 0) - (a.porcentajeCoincidencia || 0);
        }
        if ((b.tierCoincidencia || 0) !== (a.tierCoincidencia || 0)) {
            return (b.tierCoincidencia || 0) - (a.tierCoincidencia || 0);
        }
        const aHG = String(a.signatura || '').trim().toUpperCase().startsWith('HG');
        const bHG = String(b.signatura || '').trim().toUpperCase().startsWith('HG');
        if (bHG !== aHG) return bHG ? 1 : -1;
        return (a.titulo || '').localeCompare(b.titulo || '', 'es');
    }

    function ejecutarAlgoritmoBusqueda(libros, textoIngresado) {
        const { STOP_WORDS, limpiarTexto } = global.BUOUtils;
        const textoLimpioBusqueda = String(textoIngresado || '').trim();
        if (!textoLimpioBusqueda || !Array.isArray(libros)) {
            return { tipo: 'vacio', resultados: [], total: 0 };
        }

        const esPreNormalizado = Boolean(libros._buoPreNormalizado === true);
        const librosNormalizados = esPreNormalizado
            ? libros
            : libros.map(item =>
                item && typeof item._tNorm === 'string' && typeof item._tPad === 'string'
                    ? item
                    : normalizarRegistroLibro(item)
            ).filter(item => !item.signatura.toUpperCase().startsWith('EXP'));

        const queryNorm = limpiarTexto(textoLimpioBusqueda);
        if (!queryNorm) {
            return { tipo: 'vacio', resultados: [], total: 0 };
        }
        const palabrasQuery = queryNorm.split(/\s+/).filter(p => p.length > 0);
        const keywords = palabrasQuery.filter(p => !STOP_WORDS.has(p));
        const terms = keywords.length > 0 ? keywords : palabrasQuery;

        let resultados = [];

        // 0. Búsqueda por Signatura (solo códigos reales de signatura, nunca palabras alfabéticas cortas como "Sab")
        const pareceSignatura = /^(HG|HGF|HR|HRA|HI|HT|HE|HMONT|HMSR|HPP|HCD|AC|FPP|F|H|LCR|LPP|LAST|LCT|LADON|LBCG|LDICC|LGF|LBAE|LTOPO|LDP|L)\s*[\d\/\-]/i.test(textoLimpioBusqueda)
            || /^(HG|HGF|HMONT|HMSR|LCR|LPP|HPP|FPP|LDP)$/i.test(textoLimpioBusqueda)
            || (/^[A-Za-z]{1,6}\d/.test(textoLimpioBusqueda) && !/\s/.test(textoLimpioBusqueda))
            || (/\//.test(textoLimpioBusqueda) && /\d/.test(textoLimpioBusqueda));

        if (pareceSignatura) {
            const resultadosSignatura = librosNormalizados.filter(libro => libro._sNorm.includes(queryNorm));
            if (resultadosSignatura.length > 0) {
                const agrupadosSig = agruparConEjemplares(resultadosSignatura).map(item => ({
                    ...item,
                    ...calcularCoincidenciaLibro(item, queryNorm, terms, 'signatura')
                }));
                agrupadosSig.sort(compararPorRelevancia);
                return {
                    tipo: 'signatura',
                    terminoUsado: textoLimpioBusqueda,
                    resultados: agrupadosSig,
                    total: agrupadosSig.length
                };
            }
        }

        // PASADA PRINCIPAL PRECISA (sin inflar resultados):
        // Combina:
        //   1. Coincidencias cruzadas Autor+Título (p. ej. "fenomenología de Hegel" / "fenomenología Hegel")
        //   2. Frase exacta o todas las palabras clave como palabras completas en Título (independiente de preposiciones u orden)
        //   3. Todas las palabras clave como palabras completas en Autor
        const autorTitulo = [];
        const enTitulo = [];
        const todoAutor = [];
        const multiTerm = terms.length >= 2;
        const phraseNeedle = ` ${queryNorm} `;

        for (const libro of librosNormalizados) {
            const aPad = libro._aPad || (libro._aNorm ? ` ${libro._aNorm} ` : ' ');
            const tPad = libro._tPad || (libro._tNorm ? ` ${libro._tNorm} ` : ' ');

            if (multiTerm && evaluarCruceAutorTitulo(aPad, tPad, terms, false)) {
                autorTitulo.push(libro);
                continue;
            }
            if (
                tPad.includes(phraseNeedle) ||
                (terms.length > 0 && terms.every(kw => contienePalabraExacta(tPad, kw)))
            ) {
                enTitulo.push(libro);
                continue;
            }
            if (terms.length > 0 && terms.every(kw => contienePalabraExacta(aPad, kw))) {
                todoAutor.push(libro);
            }
        }

        resultados = autorTitulo.concat(enTitulo, todoAutor);

        // RESPALDOS PROGRESIVOS (solo si la pasada principal no encontró resultados):
        // R1: Todas las palabras clave al inicio de palabra en Título (plurales/flexiones)
        if (resultados.length === 0 && terms.length > 0) {
            resultados = librosNormalizados.filter(libro => {
                const tPad = libro._tPad || (libro._tNorm ? ` ${libro._tNorm} ` : ' ');
                return terms.every(kw => contieneInicioPalabra(tPad, kw));
            });
        }

        // R3: Cruce Autor (inicio de palabra) + Título (inicio de palabra), p. ej. apellidos parciales
        if (resultados.length === 0 && multiTerm) {
            resultados = librosNormalizados.filter(libro => {
                const aPad = libro._aPad || (libro._aNorm ? ` ${libro._aNorm} ` : ' ');
                const tPad = libro._tPad || (libro._tNorm ? ` ${libro._tNorm} ` : ' ');
                return Boolean(evaluarCruceAutorTitulo(aPad, tPad, terms, true));
            });
        }

        // R4: Respaldo flexible por subcadena estricta (AND) en Título o Autor
        if (resultados.length === 0) {
            resultados = librosNormalizados.filter(libro => libro._tNorm.includes(queryNorm));
        }
        if (resultados.length === 0 && terms.length > 0) {
            resultados = librosNormalizados.filter(libro =>
                terms.every(kw => libro._tNorm.includes(kw) || libro._aNorm.includes(kw))
            );
        }

        const resultadosUnicos = agruparConEjemplares(resultados).map(item => ({
            ...item,
            ...calcularCoincidenciaLibro(item, queryNorm, terms, 'titulo_autor')
        }));
        resultadosUnicos.sort(compararPorRelevancia);

        return {
            tipo: 'titulo_autor',
            terminoUsado: textoLimpioBusqueda,
            resultados: resultadosUnicos,
            total: resultadosUnicos.length
        };
    }

    global.BUOBuscador = {
        normalizarRegistroLibro,
        agruparConEjemplares,
        cargarCatalogoLibros,
        ejecutarAlgoritmoBusqueda,
        calcularCoincidenciaLibro,
        compararPorRelevancia,
        sanitizarUrlCaratula,
        generarClavesCaratula,
        cargarMapaCaratulas,
        resolverCaratulaLibro
    };
})(window);
