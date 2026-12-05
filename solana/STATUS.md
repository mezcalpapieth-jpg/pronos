# Pronos × Worm en Solana Devnet: qué se hizo y qué falta

Actualizado el 5 de diciembre de 2026

## Resumen

Se construyó el Milestone 0–1 del roadmap del torneo Worm en Solana: un programa on-chain donde un usuario compra YES o NO de un mercado con una cotización co-firmada por Pronos, el mercado se finaliza y el ganador cobra (claim), todo con MXNP de prueba. El código está en el [PR #24](https://github.com/mezcalpapieth-jpg/pronos/pull/24) (borrador, hacia la rama `worm`, branch `claude/project-thread-gxq8qb`) con pruebas en Rust y en JS.

El programa `FRpkfFXXLHqiqX7gXjcUqbbnLFfVYkyjkTFy8ZaGJAAJ` está desplegado y tiene una transacción de despliegue finalizada en Solana Devnet. En el slot finalizado `529765977`, la configuración, la bóveda y el mercado SOL $50 todavía no existían. La cuenta pública del admin previsto tenía 1.3 SOL de Devnet. El ensayo requiere acceso autorizado a los firmantes previstos.

El ensayo del torneo usa el contrato de **SOL $50** del evento de diciembre. El mercado real sigue abierto. El ensayo usa un libro sintético, un ganador simulado revisado y MXNP de prueba. Se verificó el flujo de compra y cobro en LiteSVM con el binario desplegado. La prueba pública del flujo completo en Devnet queda pendiente.

## Qué se construyó en el PR #24

**Programa on-chain** (`solana/programs/pronos_tournament`, Anchor 0.31.1):

- Instrucciones: `initialize`, `set_buys_paused`, `create_market`, `set_market_paused`, `buy`, `finalize`, `claim`, `withdraw`.
- Cada compra necesita dos firmas: la del comprador y la de la llave de cotización de Pronos. Cada cotización solo se puede usar una vez (se guarda un recibo on-chain, PDA `"quote" + quote_id`).
- El dinero vive en una bóveda (PDA) del programa. Antes de aceptar una compra, el programa revisa que la bóveda alcance para pagar el peor caso de todos los mercados abiertos (suma de max(YES, NO)) más lo que se debe en los finalizados.
- Pagos solo 1/0 (como Polymarket, escala 1e6), 6 decimales, comisión de 5% (500 bps) del nocional redondeada hacia arriba.
- Cada mercado queda amarrado a un hash del registro del mercado de Worm, para que nadie lo cambie después.
- Seeds: `"config"`, `"vault"`, `"market" + cycle_id (u32 LE) + market_key`, `"position" + market + owner`, `"quote" + quote_id`.
- Anchor 0.32 no se usa porque no puede hacer CPI en pruebas nativas (solana-program-test).

**Pruebas en Rust** (`solana/programs/pronos_tournament/tests/flow.rs`): dos billeteras comprando hasta cobrar, rechazo de compra cuando la bóveda no alcanza, un segundo claim que no paga dos veces, y vectores de bytes que se comparan contra el cliente JS.

**Cotizador en el backend** (`frontend/api/_lib/worm-solana-quote.js`, 10 pruebas, `npm run test:worm-solana`): toma el libro de órdenes de Worm (en vivo, con máximo 5 segundos de antigüedad, o un fixture de replay), calcula precio, comisión y total, y arma la cotización firmada.

**Cliente y ensayo** (`solana/client`): arma y verifica transacciones, decodifica eventos, concilia saldos, y un CLI `rehearsal.mjs` con los pasos `keys`, `review`, `setup`, `buy`, `pause`, `finalize`, `claim`, `reconcile` y `run`. Revisa que esté en Devnet (genesis hash) antes de tocar nada y escribe la prueba en `solana/rehearsal/runs/`.

## Despliegue en Devnet

**Lo que no funcionó:** Solana Playground (los dos sitios) y el CLI 2.x compilan bien, pero Devnet rechaza el programa con un error de `sbpf_version`. Devnet ya corre Agave 4.5 y solo acepta programas sBPF v3. El faucet de Devnet además nos limitó el SOL por varias horas.

**Lo que sí funcionó:** compilar con Agave 4.4.2 usando `cargo build-sbf --arch v3` y desplegar desde la Mac de Mez.

| Dato | Valor |
| --- | --- |
| Program ID | `FRpkfFXXLHqiqX7gXjcUqbbnLFfVYkyjkTFy8ZaGJAAJ` |
| Firma del deploy | `2cYi9P2VtyS3EPGa2tuW2ZhtgneEbTEkFfmEEp2raDcBEGJrQGmmdtN3oVbfUM9zj5eKbuCqr9QZL4UC1wNmawXc` |
| ProgramData | `D5J7zTq1STJqcZRFJSxJ9Mr6oYiW9bCnC8W1bgKiaS5s` |
| Upgrade authority | `GYi5xGC8WmRXjqKvBzgrwkgLyNrBADJfSsSAPobXoTSq` |

**Llaves públicas del ensayo:**

- Admin `8WE5LBLah6avdAPzQ5nRNAccYMEun4MdVpu7bsxW5s8B`
- Cotizador `KiSRtYXm5wUs9LhtJT2MGdmhKKASp9Yy3yhZMMJrMqs`
- Resolver `78VG6u1DyLgqa1BzovMirgqZBWoYEdCmUjwN6q73Yk3b`
- Comprador A `D4xJ57RsutkwXMsT98xteqkzDWUhbLumrznZ1jL7dUr8`
- Comprador B `83s4rRdPcTtLGrdvDrX4JpU9qgU2vPK4dC2NBU7oAJX5`

## Ensayo histórico de tenis

El escenario de tenis se conserva para el ensayo histórico. El mapeo de resultados se revisa antes de usarlo, igual que en el ensayo de SOL.

**Mercado elegido:** "Hersonissos 5: Michael Geerts vs Leo Raquillet, Set 1 Winner" (Worm `8muWnbdk…`, padre `6yzT6m1bZNtPDLAAv5VLGkiv5fjVDFMmUskyT94Vm2fb`).

**Mapeo:** YES = Michael Geerts (slot 0), NO = Leo Raquillet.

**Evidencia de Polymarket:** la condición `0x01055fd3c363510e85b7a4a616c6e40956000000000000000000000000000000` tiene outcomes ["Michael Geerts", "Leo Raquillet"] y pagos [1000000, 0], o sea ganó Geerts. UMA la liquidó el 2026-12-04 13:52 UTC sin disputa. El partido empezó a las 12:05 UTC. El registro de Worm todavía dice outcome `null`, por eso se usa Polymarket como fuente.

**Resultado esperado:** pago [1, 0]. El comprador que tenga YES cobra 1 MXNP por acción y el de NO cobra 0.

## Ensayo del torneo en el navegador

1. Cargar los firmantes previstos desde el directorio privado del operador y revisar el ganador simulado de SOL $50.
2. Ejecutar `setup` y conectar el Preview al mismo programa, mint, mercado, autoridades y registro revisado.
3. Comprar 100 YES con la billetera A y 100 NO con la billetera B desde el navegador. Importar las dos firmas finalizadas y ejecutar `finalize` después del corte.
4. Cobrar desde ambas billeteras, importar las firmas y generar el JSON público con `browser-proof`.

Los comandos están en el [README](README.md#sol-50-hosted-browser-rehearsal). El ensayo automático de CLI consume las dos posiciones y debe ejecutarse por separado del ensayo del navegador.
