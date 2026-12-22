## Automatizaciones
- `agente_v3_envio_por_ciudad`: cuando la clienta dice su ciudad, el agente V3 consulta Gestión (`/api/transporte/ubicaciones`) y responde al instante con el envío y el total, marca el chat Caliente y avisa a la asesora que la clienta ya vio el total; sin precio de envío cargado o con Gestión sin respuesta en 5 s, pasa a la asesora como antes.
