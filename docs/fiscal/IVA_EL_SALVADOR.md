# IVA y pago a cuenta en El Salvador — cómo funciona y cómo lo calcula Freakie Dogs

> Memoria fiscal del ERP. Creada 11-dic-2026 al rehacer el cuadro de impuestos 2026 de Angel (contador).
> Normas citadas de copias de la Ley IVA (MH, ≈2020) y del Código Tributario (2019): puede haber reformas posteriores. Validar con Angel.
> Hoja de trabajo 2026: Google Sheet «Freakie Dogs — IVA y Pago a Cuenta 2026 (ventas, compras, amnistía)» en el Drive de freakiedogs@gmail.com.

## 1. Las reglas

| Tema | Regla |
|---|---|
| Tasa IVA | 13 % (LIVA Art. 54) |
| IVA del mes | Débito fiscal − crédito fiscal − IVA percibido/retenido por terceros − anticipo 2 % tarjetas − remanente anterior. Negativo ⇒ remanente al mes siguiente (LIVA Art. 64 y 93). |
| Débito, Factura consumidor final (DTE-01) | El precio **ya incluye IVA**: IVA = total × 13/113 (≈11.5 %). **Nunca** total × 13 %. |
| Débito, CCF emitido (DTE-03) | IVA separado = neto × 13 %. Las NC (DTE-05) restan. |
| Propina | No es base del IVA si consta en el documento (LIVA Art. 49). El DTEaaS la manda como `noGravado`. |
| Crédito fiscal | Solo CCF/ND a nombre de FREAKIE DOGS S.A. de C.V. (NIT 0614-051223-101-0), con IVA separado, en el Libro de Compras. Se deduce en el mes de emisión o hasta 3 meses después (LIVA Art. 63). Facturas 01 y Sujeto Excluido (14) no dan crédito. |
| IVA percibido 1 % | Lo cobra un Gran Contribuyente al vendernos (≥ $100). Pago a cuenta de nuestro IVA: se resta en el F-07 del mismo mes (CT Art. 163). Campo `ivaPerci1` del CCF. |
| Anticipo 2 % tarjetas | Serfinsa / N1co retienen 2 % del monto **sin IVA** cobrado con tarjeta (CT Art. 162-A). Se acredita en el F-07 (casilla 161). Pedir comprobantes. |
| Pago a cuenta ISR (F-14) | 1.75 % de ingresos brutos del mes **sin IVA** (y sin propinas) + retenciones de renta (planilla, servicios) (CT Art. 151). |
| Vencimiento F-07 y F-14 | 10 primeros días hábiles del mes siguiente. |
| Libros | Compras, Ventas a Consumidor Final, Ventas a Contribuyentes (CT Art. 141). En el ERP: Finanzas → 📒 Libros Contables (`src/lib/reportesContabilidad.js`). |
| Multas sin amnistía | No declarar 40 %; tardío 5/10/15/20 % según meses (CT 238); pago a cuenta no enterado 75 %, tardío 50 % (CT 247); retenciones no enteradas 100 % (CT 246); atenuante 75 % si se corrige antes de requerimiento (CT 261); + intereses. |

## 2. Qué se presenta cada mes
1. **F-07** con anexos: ventas a consumidor final (resumen diario por código de generación — formato de Angel en `LibrosContablesView`), ventas a contribuyentes (CCF emitidos), compras (CCF recibidos), percepciones/retenciones/anticipos.
2. **F-14**: pago a cuenta + retenciones de renta.
3. **F-930** (informe de retenciones/percepciones/anticipos) según calendario tributario.

## 3. De dónde salen los datos en el ERP
| Dato | Fuente |
|---|---|
| Ventas con DTE ene–jul 2026 | `quanto_ordenes` (facturador Quanto, `codigo_generacion` no nulo). Para tipo 01 `total_gravada` viene **con IVA**; `total_iva` = IVA contenido. |
| Ventas con DTE desde 10-jul-2026 | `v_dtes_emitidos` (= `dte_service.documents` de Freakie), estados `aceptado`/`contingencia`. `monto_gravado` viene en 0 en esa vista: neto = `monto_iva` / 0.13. |
| PeYa | `v_peya_ventas_diario` (CSV de la plataforma ene–ago, POS `tipo='pedidos_ya'` desde sep). **No tienen DTE**: ni en Quanto ene–jun ni en el POS (≈4,400 pedidos/mes sin factura). |
| POS cobrado sin DTE | `pos_cuentas` estado `cobrada` y `dte_uuid` nulo (sobre todo `delivery_propio`, $9–15K/mes sep–nov). |
| Compras | `compras_dte` (`invalidado=false`). IVA real en `json_original.resumen.tributos` código 20; percibido en `resumen.ivaPerci1`. |
| Tarjeta | `v_ventas_sucursal_diario.tarjeta` (Quanto) + `v_pos_ventas_diario.tarjeta` (POS). Incluye propina. |
| Retenciones de renta | No confiables en `planilla_detalle.descuento_isr` (may–jun casi 0). Usar el dato de Angel. |

## 4. Hallazgos al revisar el cuadro de Angel (11-dic-2026)
- **IVA sobre IVA:** Angel calcula débito = ventas CON IVA × 13 %. Verificado exacto en feb, jul, ago y sep. Sobrestima ≈13 %.
- **Pago a cuenta sobre ventas con IVA** (debe ser sin IVA ni propina).
- **Base de ventas inconsistente:** ene–jul = solo DTE de Quanto (sin PeYa); ago–sep = total POS menos propina (con PeYa y delivery sin DTE).
- **Libro de compras incompleto:** 668 CCF del ERP (≈$22.1K de IVA ene–nov) no están en su libro de 4,290 documentos.
- **Remanente dic-2025 de $5,117.15** implícito en enero (sale por diferencia; confirmar con el F-07 de dic-2025).
- Septiembre: su total pago a cuenta ($6,490.15) no es PCTA + retenciones ($6,823.48).
- **La decisión que más mueve el número es PeYa:** con las ventas sin DTE el IVA ene–nov da ≈$99.3K; sin ellas, ≈$16K.

## 5. Amnistía 2026
- D.L. 690 (aprobado 21-oct-2026, D.O. 23-oct-2026). Cubre obligaciones vencidas hasta 30-sep-2026 (F-07/F-14 ene–sep). **Plazo según prensa: 11-dic-2026.**
- Perdona 100 % de multas, intereses y recargos; **no** el impuesto.
- Plan de pagos: hasta 9 cuotas = prima 10 % el día de la resolución + 8 cuotas. Incumplir una cuota revive multas e intereses. (Las columnas «10 %» del cuadro de Angel son esa prima.)
- Oct y nov 2026 quedan fuera: declarar normal (oct ya con recargo).
- Fuentes: elsalvador.com, eldiariodehoy.com, diario.elmundo.sv, infobae.com (dic-2026). No se pudo leer el Diario Oficial.
