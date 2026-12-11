# Workflow -- eBass

<!-- Gerado por /workspace-workflow-setup em 2026-12-11.
     Ambiente: terse (Cline + modelo rápido) / Windows + PowerShell.
     Proveniência: (user) você nomeou, (docs) achado no README/script, (proposed) padrão de stack. -->

> Este arquivo é orientação, não imposição. Hooks do Cline podem bloquear um comando,
> mas são opcionais -- nada aqui é enforçado pela máquina.

## Branch

- Trabalhe em branch. Nunca commit direto na `main`.
- `feat/<slug>` para comportamento novo, `fix/<slug>` para correção, `chore/<slug>` para o resto.
- Uma tarefa por branch. Não misture refactor com feature.
- Merge ou push só com `node tools/check-ui.mjs` passando.
- Pedido não relacionado no meio da tarefa: perguntar se abre outra branch.

## Plan -> Act

- Em Plan, produza o plano e pare. Nenhum edit antes de trocar para Act.
- O plano nomeia os arquivos que vai tocar e o comando que prova (o check).
- Uma tarefa = um plano. Não replaneje na mesma mensagem.
- Em Act, execute. Problema novo volta para o Plan, não vira edit improvisado.

## Test / Lint / Build

```powershell
node tools/check-ui.mjs      # único gate (docs: README + tools/check-ui.mjs)
```

- Sem build, sem linter, sem suíte de testes. O check acima é o gate.
- Rode após qualquer mudança em `index.html`, `assets/js/` ou `assets/css/`.
- Mostre o comando e o exit code ao afirmar que passou.
- Nunca dizer "pronto" com o check falhando ou sem rodar.

## Commit

- Conventional Commits: `tipo(escopo): assunto` -- imperativo, até 72 colunas.
- Um commit = uma intenção. Sem commits "e".
- `feat(extractor): add jina fallback` / `fix(download): stop retry loop on 401` / `chore: bump check ids`
- Nunca commitar `.env*`, `repomix-output.xml`, `node_modules/`.

## Prohibitions

1. Nunca apagar-e-recreiar um arquivo para driblar um edit que falhou. Corrija o edit.
2. Nunca repetir o mesmo comando ou tool call mais de 2x só mudando cosmética (espera, flag, payload).
   Após 2 falhas idênticas, pare e reporte: o que vejo, o que descobri, o que você pode fazer.
3. Nunca reportar tarefa concluída sem rodar o check, ou com ele falhando.
4. Nunca commitar `.env*`, chaves, tokens ou dumps (`repomix-output.xml`).
5. Nunca `git push --force` nem reescrever histórico já publicado.
6. Nunca `git clean -fd`, `git reset --hard` ou `git checkout .` sobre trabalho não commitado.
7. Nunca editar arquivo fora dos que o plano nomeou sem avisar antes.
8. Nunca mexer em `node_modules/`, `dist/`, `.tmp/`.

## Project conventions

Inferido do código em 2026-12-11. Verifique antes de confiar -- são observações, não decisões.

- JS e HTML se ligam só por ids, handlers inline e classes fixas; o contrato é o que o check valida. <!-- tools/check-ui.mjs -->
- Config central em `assets/js/config.js`; nada mais guarda valor que mude por deploy. <!-- README.md -->
- `assets/css/main.css` é o entry que importa base, components e app. <!-- README.md -->
- Sem dependências e sem build: abre `index.html` ou serve a pasta. <!-- README.md -->
- Download passa por agente local em `127.0.0.1:8787`. <!-- README.md -->
