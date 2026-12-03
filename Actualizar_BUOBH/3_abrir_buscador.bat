@echo off
REM ============================================================
REM  Biblioteca de Humanidades - Buscador OPAC / BNE (Web)
REM  Arranca el proxy local (permite consultar OPAC UniOvi y BNE
REM  sin bloqueos CORS) y abre 3_buscarenopac.html en el navegador.
REM ============================================================
setlocal
chcp 65001 >nul
cd /d "%~dp0"

where python >nul 2>&1
if %errorlevel%==0 (
    python 3_iniciar_buscador_web.py
    goto :fin
)

where py >nul 2>&1
if %errorlevel%==0 (
    py -3 3_iniciar_buscador_web.py
    goto :fin
)

echo.
echo  [AVISO] No se ha encontrado Python instalado.
echo  Se abrira 3_buscarenopac.html directamente en el navegador
echo  (podras usar OpenLibrary, Google Books y la sustitucion en libros1..N.json;
echo   para consultar tambien OPAC UniOvi y BNE instala Python desde python.org).
echo.
start "" "%~dp03_buscarenopac.html"
pause

:fin
endlocal
