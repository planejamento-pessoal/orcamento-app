package com.bruno.orcamento;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Avisos de vencimento ("Vence hoje: Enel, Internet. Não esqueça de pagar").
 *
 * Tudo acontece no celular, sem servidor: o app (página) manda a lista dos próximos avisos (dia, hora e texto) pela ponte
 * (agendarAvisos); aqui ela é conferida, guardada e o Android é pedido para acordar o app no próximo horário. Quando o
 * alarme toca, o aviso aparece, o próximo é agendado, e o celular ligando de novo (BOOT_COMPLETED) agenda tudo outra vez.
 * A lista é apagada quando a pessoa sai do app (a página manda uma lista vazia). Nunca sai nada daqui para a internet.
 *
 * Observações: o Android pode atrasar alarmes de apps em segundo plano (economia de bateria; em alguns aparelhos é preciso
 * liberar o app em "sem restrição de bateria"). A tela bloqueada mostra só "Há contas vencendo hoje"; os nomes só
 * aparecem com o celular destravado.
 */
public class AvisoReceiver extends BroadcastReceiver {
    static final String ACAO_ALARME = "com.bruno.orcamento.AVISO_ALARME";
    private static final String CANAL = "vencimentos";
    private static final String PREFS = "avisos";
    private static final String CHAVE = "lista";
    private static final int MAX_AVISOS = 70;
    private static final int MAX_TEXTO = 220;
    private static final long UM_DIA = 24L * 60 * 60 * 1000;

    @Override
    public void onReceive(Context ctx, Intent intent) {
        String acao = intent == null ? null : intent.getAction();
        if (!ACAO_ALARME.equals(acao) && !Intent.ACTION_BOOT_COMPLETED.equals(acao)) return;
        try {
            long agora = System.currentTimeMillis();
            JSONArray lista = ler(ctx), resto = new JSONArray();
            for (int i = 0; i < lista.length(); i++) {
                JSONObject o = lista.getJSONObject(i);
                long ms = o.getLong("ms");
                if (ms <= agora + 60_000L) {
                    // o que já passou há mais de 12 h (celular desligado o dia todo) não vale mais
                    if (ms >= agora - 12L * 60 * 60 * 1000) mostrar(ctx, ms, o.getString("texto"));
                } else {
                    resto.put(o);
                }
            }
            guardar(ctx, resto);
        } catch (JSONException e) {
            guardar(ctx, new JSONArray());
        } catch (RuntimeException e) {
            // não deixa um erro de aviso derrubar nada
        }
        agendarProximo(ctx);
    }

    /** Confere o que a página mandou, guarda e agenda. Texto inválido ou fora do limite é descartado. */
    static void salvar(Context ctx, String json) {
        JSONArray limpo = new JSONArray();
        long agora = System.currentTimeMillis();
        try {
            JSONArray em = new JSONArray(json == null ? "[]" : json);
            for (int i = 0; i < em.length() && limpo.length() < MAX_AVISOS; i++) {
                JSONObject o = em.optJSONObject(i);
                if (o == null) continue;
                long ms = o.optLong("ms", 0);
                String t = o.optString("texto", "");
                if (ms < agora - 60_000L || ms > agora + 100 * UM_DIA) continue;
                if (t.length() == 0 || t.length() > MAX_TEXTO) continue;
                JSONObject n = new JSONObject();
                n.put("ms", ms);
                n.put("texto", t);
                limpo.put(n);
            }
        } catch (JSONException e) {
            limpo = new JSONArray();
        }
        guardar(ctx, limpo);
        agendarProximo(ctx);
    }

    private static JSONArray ler(Context ctx) throws JSONException {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        return new JSONArray(p.getString(CHAVE, "[]"));
    }

    private static void guardar(Context ctx, JSONArray lista) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(CHAVE, lista.toString()).apply();
    }

    private static PendingIntent alarmeIntent(Context ctx) {
        Intent i = new Intent(ctx, AvisoReceiver.class).setAction(ACAO_ALARME);
        return PendingIntent.getBroadcast(ctx, 1, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /** Pede ao Android para acordar o app no horário do próximo aviso (um alarme por vez). */
    static void agendarProximo(Context ctx) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent pi = alarmeIntent(ctx);
        am.cancel(pi);
        try {
            JSONArray lista = ler(ctx);
            long proximo = Long.MAX_VALUE;
            for (int i = 0; i < lista.length(); i++) proximo = Math.min(proximo, lista.getJSONObject(i).getLong("ms"));
            if (proximo != Long.MAX_VALUE) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, proximo, pi);
        } catch (JSONException | RuntimeException e) {
            // sem alarme: o próximo agendamento vem quando o app abrir
        }
    }

    private static void mostrar(Context ctx, long ms, String texto) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        nm.createNotificationChannel(new NotificationChannel(CANAL, "Vencimentos", NotificationManager.IMPORTANCE_HIGH));
        Intent abrir = new Intent(ctx, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent toque = PendingIntent.getActivity(ctx, 2, abrir, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification publica = new Notification.Builder(ctx, CANAL)
                .setSmallIcon(R.drawable.ic_aviso)
                .setContentTitle("Orçamento")
                .setContentText("Há contas vencendo hoje.")
                .build();
        Notification n = new Notification.Builder(ctx, CANAL)
                .setSmallIcon(R.drawable.ic_aviso)
                .setContentTitle("Conta vencendo hoje")
                .setContentText(texto)
                .setStyle(new Notification.BigTextStyle().bigText(texto))
                .setContentIntent(toque)
                .setAutoCancel(true)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setPublicVersion(publica)
                .build();
        nm.notify((int) (ms / 60_000L), n);
    }
}
