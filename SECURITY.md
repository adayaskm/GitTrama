# Segurança

## Versões com suporte

Só a versão mais recente da [página de Releases](https://github.com/adayaskm/GitTrama/releases/latest) recebe correções de segurança.

## Como relatar uma vulnerabilidade

Não abra uma issue pública. Use **Report a vulnerability** na aba [Security](https://github.com/adayaskm/GitTrama/security) deste repositório, descrevendo:

- o que acontece e qual o impacto;
- os passos para reproduzir (versão do GitTrama, do Git e do Windows);
- se possível, um repositório de exemplo.

## Como o app se protege

O modelo de segurança (interface isolada, IPC validado, tokens cifrados pelo Windows, Git sem shell e executável endurecido) está descrito em [docs/arquitetura.md](docs/arquitetura.md#segurança).

## Verificar o download

Cada arquivo da página de Releases mostra o SHA-256 calculado pelo GitHub. Para conferir o ZIP baixado:

```powershell
Get-FileHash .\GitTrama-Windows-x64-<versão>.zip -Algorithm SHA256
```
