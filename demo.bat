@echo off
:: ---------------------------------------------------------------------------
::  Demo AI Job-Hunt Pipeline - nhap dup la chay, khong can API key.
::
::  FILE NAY PHAI THUAN ASCII. Khong bo dau tieng Viet, khong em-dash.
::  cmd.exe doc file .bat theo codepage CU, truoc khi chcp 65001 kip chay.
::  Ky tu UTF-8 nhieu byte lam parser lech va no bat dau THUC THI ca dong
::  comment. Tieng Viet co dau de Bun in ra - output cua Bun khong di qua
::  parser nen khong dinh loi nay.
::
::  chcp 65001    : de tieng Viet trong output cua Bun khong ra ky tu rac.
::  call bun ...  : BAT BUOC. Bun cai qua npm la bun.cmd (mot file .bat).
::                  Goi .bat tu .bat ma thieu "call" thi quyen dieu khien
::                  chuyen di va KHONG quay lai - menu chet sau demo dau tien.
::  cd /d "%~dp0" : nhap dup tu cho khac van chay dung thu muc repo.
:: ---------------------------------------------------------------------------
chcp 65001 >nul
cd /d "%~dp0"
title Demo - AI Job-Hunt Pipeline

:: ---------------------------------------------------------------------------
::  Tim Bun ma KHONG phu thuoc vao PATH.
::
::  "%%~$PATH:I" la cu phap co san cua cmd de tim file tren PATH - khong can
::  goi where.exe. Neu PATH thieu (vi du tien trinh cha giu ban PATH cu chup
::  luc no khoi dong), ta do tiep cac vi tri cai dat quen thuoc.
::
::  Ban truoc dung "where bun" roi quy MOI that bai thanh "khong co Bun" -
::  sai, vi where.exe that bai cung tra errorlevel >= 1.
:: ---------------------------------------------------------------------------
set "BUN="
for %%I in (bun.exe) do if not defined BUN set "BUN=%%~$PATH:I"
for %%I in (bun.cmd) do if not defined BUN set "BUN=%%~$PATH:I"
if not defined BUN if exist "%APPDATA%\npm\node_modules\bun\bin\bun.exe" set "BUN=%APPDATA%\npm\node_modules\bun\bin\bun.exe"
if not defined BUN if exist "%APPDATA%\npm\bun.cmd"          set "BUN=%APPDATA%\npm\bun.cmd"
if not defined BUN if exist "%APPDATA%\npm\bun.exe"          set "BUN=%APPDATA%\npm\bun.exe"
if not defined BUN if exist "%USERPROFILE%\.bun\bin\bun.exe" set "BUN=%USERPROFILE%\.bun\bin\bun.exe"
if not defined BUN if exist "%LOCALAPPDATA%\bun\bun.exe"     set "BUN=%LOCALAPPDATA%\bun\bun.exe"

if not defined BUN (
  echo.
  echo   Khong tim thay Bun. Da do nhung cho sau:
  echo.
  echo     - PATH
  echo     - %APPDATA%\npm\bun.cmd
  echo     - %USERPROFILE%\.bun\bin\bun.exe
  echo     - %LOCALAPPDATA%\bun\bun.exe
  echo.
  echo   Neu Bun nam cho khac, chay lenh nay roi bao lai duong dan:
  echo     where bun
  echo.
  pause
  exit /b 1
)

:menu
cls
echo.
echo   ===========================================================
echo     AI JOB-HUNT PIPELINE - DEMO
echo     Khong can API key. Khong goi mang. Khong dung du lieu that.
echo   ===========================================================
echo.
echo     [1]  Toi uu chi phi token  - loc offline truoc khi goi LLM
echo     [2]  Phan loai email       - bang luat, 0 token
echo     [3]  Xu ly loi             - guardrail khi API hong
echo.
echo     [4]  Chay ca 3 lien tiep   ^<-- che do quay man hinh
echo     [5]  Bat tracker (du lieu gia)
echo.
echo     [6]  Xoa va nap lai du lieu demo
echo     [0]  Thoat
echo.
echo   Bun: %BUN%
echo.

choice /c 1234560 /n /m "   Chon: "
set "PICK=%errorlevel%"

if "%PICK%"=="1" goto d1
if "%PICK%"=="2" goto d2
if "%PICK%"=="3" goto d3
if "%PICK%"=="4" goto all
if "%PICK%"=="5" goto tracker
if "%PICK%"=="6" goto reset
if "%PICK%"=="7" exit /b 0
goto menu

:d1
cls
call "%BUN%" run demo/cost-control.ts
goto xong

:d2
cls
call "%BUN%" run demo/email-triage.ts
goto xong

:d3
cls
call "%BUN%" run demo/error-handling.ts
goto xong

:all
cls
call "%BUN%" run demo/cost-control.ts
echo.
pause
cls
call "%BUN%" run demo/email-triage.ts
echo.
pause
cls
call "%BUN%" run demo/error-handling.ts
goto xong

:reset
if exist "data\demo.db" del /q "data\demo.db" 2>nul
if exist "data\demo.db-wal" del /q "data\demo.db-wal" 2>nul
if exist "data\demo.db-shm" del /q "data\demo.db-shm" 2>nul
echo.
echo   Da xoa du lieu demo cu.
call :seed
goto xong

:tracker
if not exist "data\demo.db" call :seed
echo.
echo   Tracker: http://127.0.0.1:4321
echo   Dung lai: nhan Ctrl+C
echo.
echo   DB_PATH=data/demo.db  -^> khong dung vao ho so that
echo   POLL_MINUTES=0        -^> khong doc hop thu that
echo.
start "" "http://127.0.0.1:4321"
:: setlocal de DB_PATH khong ro ri sang lua chon khac trong cung phien
setlocal
set "DB_PATH=data/demo.db"
set "POLL_MINUTES=0"
call "%BUN%" run src/server.ts
endlocal
goto xong

:seed
:: Goi qua "call :seed" nen setlocal o day tu huy khi return.
setlocal
set "DB_PATH=data/demo.db"
call "%BUN%" run demo/seed.ts
endlocal
exit /b 0

:xong
echo.
pause
goto menu
