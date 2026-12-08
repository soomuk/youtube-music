[Setup]
AppId=StillMusicLocal
AppName=Still Music
AppVersion=1.0.0
DefaultDirName={localappdata}\Programs\Still Music
DefaultGroupName=Still Music
PrivilegesRequired=lowest
OutputBaseFilename=Still-Music-Setup
OutputDir=installer
Compression=lzma2
SolidCompression=yes

[Files]
Source: "dist\StillMusic\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\Still Music"; Filename: "{app}\StillMusic.exe"

[Run]
Filename: "{app}\StillMusic.exe"; Description: "Open Still Music"; Flags: nowait postinstall skipifsilent
