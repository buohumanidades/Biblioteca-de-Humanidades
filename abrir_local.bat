@echo off
REM ============================================================
REM  Biblioteca de Humanidades - Servidor local
REM  Abre la web en http://localhost:8000 usando Python o Node.
REM  (Es necesario un servidor: los JSON se cargan con fetch y
REM   no funcionan abriendo index.html con doble clic.)
REM ============================================================
setlocal
chcp 65001 >nul
cd /d "%~dp0"

set "PORT=8000"
set "URL=http://localhost:%PORT%/index.html"

echo.
echo  Biblioteca de Humanidades - servidor local
echo  Carpeta: %CD%
echo  Direccion: %URL%
echo  (Cierra esta ventana o pulsa Ctrl+C para detener el servidor)
echo.

where python >nul 2>&1
if %errorlevel%==0 (
    start "" cmd /c "timeout /t 2 /nobreak >nul & start "" "%URL%""
    python -m http.server %PORT%
    goto :fin
)

where py >nul 2>&1
if %errorlevel%==0 (
    start "" cmd /c "timeout /t 2 /nobreak >nul & start "" "%URL%""
    py -3 -m http.server %PORT%
    goto :fin
)

where npx >nul 2>&1
if %errorlevel%==0 (
    start "" cmd /c "timeout /t 4 /nobreak >nul & start "" "%URL%""
    npx --yes http-server -p %PORT% -c-1
    goto :fin
)

echo  [ERROR] No se ha encontrado Python ni Node.js.
echo  Instala Python desde https://www.python.org/downloads/
echo  (marca la casilla "Add Python to PATH") y vuelve a ejecutar este archivo.
echo.
pause

:fin
endlocal
