@echo off
title Multi AutoBot — Magalu + Mercado Livre
chcp 65001 >nul

echo.
echo  ============================================
echo   Multi AutoBot — Magalu + Mercado Livre
echo  ============================================
echo.

:: Verifica se o .env existe, se nao copia o exemplo
if not exist "%~dp0backend\.env" (
    echo [AVISO] Arquivo .env nao encontrado. Copiando .env.example...
    copy "%~dp0backend\.env.example" "%~dp0backend\.env" >nul
    echo [AVISO] Configure o arquivo backend\.env antes de continuar!
    echo.
    pause
)

:: Inicia o Backend em background (sem abrir nova janela)
echo [1/2] Iniciando Backend na porta 3001...
cd /d "%~dp0backend"
start /B node src/index.js

timeout /t 3 /nobreak >nul

:: Inicia o Frontend em background (sem abrir nova janela)
echo [2/2] Iniciando Frontend na porta 5173...
cd /d "%~dp0frontend"
start /B npm run dev

:: Aguarda o Vite subir antes de abrir o browser
echo.
echo  Aguardando frontend iniciar...
timeout /t 8 /nobreak >nul

:: Abre o browser
echo  Abrindo browser...
start "" "http://localhost:5173"

echo.
echo ================================================
echo  Bot rodando nesta janela. Nao feche!
echo  Backend:  http://localhost:3001/api/status
echo  Frontend: http://localhost:5173
echo  Para encerrar: feche esta janela (Ctrl+C)
echo ================================================
echo.

cmd /k
