## Automatizaciones
- `recordatorios_del_equipo`: cada minuto (cron follows) manda por la línea interna Admin el WhatsApp de los recordatorios que llegaron a su hora, al número del equipo de la persona; hasta 3 intentos.

## Advertencias de operación
- `recordatorios_apagon`: si el sistema se apaga, al volver salen juntos los vencidos de las últimas 12 h; los más viejos quedan 'no se avisó'; si la línea Admin está caída quedan 'falló'.
