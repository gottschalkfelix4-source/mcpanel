import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Moon, Save } from 'lucide-react';
import { api } from '../lib/api';
import type { ServerDetail } from '../lib/types';
import { Button, Field, InfoNote, Panel, Toggle, useToast } from './ui';
import { useUnsavedWarning } from '../lib/useUnsavedWarning';

const MINUTES = [5, 10, 15, 20, 30, 45, 60, 120, 240];

function label(minutes: number): string {
  if (minutes < 60) return `${minutes} Minuten`;
  const hours = minutes / 60;
  return hours === 1 ? '1 Stunde' : `${hours.toLocaleString('de-DE')} Stunden`;
}

/**
 * Automatischer Standby: leere Server anhalten, beim Beitritt wieder starten.
 * Eigener Speichern-Knopf – die Änderung setzt keinen Container neu auf.
 */
export default function StandbySettings({ server, canEdit, onSaved }: {
  server: ServerDetail;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [enabled, setEnabled] = useState(server.standby.enabled);
  const [minutes, setMinutes] = useState(server.standby.minutes);
  const dirty = enabled !== server.standby.enabled || minutes !== server.standby.minutes;
  useUnsavedWarning(dirty);

  const save = useMutation({
    mutationFn: () => api.patch(`/servers/${server.id}`, { standbyEnabled: enabled, standbyMinutes: minutes }),
    onSuccess: () => {
      toast.success(enabled ? `Standby aktiv – nach ${label(minutes)} ohne Spieler.` : 'Standby ausgeschaltet.');
      onSaved();
      queryClient.invalidateQueries({ queryKey: ['servers'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <Panel
      title="Standby"
      icon={<Moon size={16} />}
      subtitle="Leere Server anhalten und beim ersten Beitrittsversuch automatisch wieder starten."
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Automatischer Standby">
          <Toggle
            checked={enabled}
            onChange={setEnabled}
            disabled={!canEdit}
            label={enabled ? 'Aktiv' : 'Aus'}
          />
        </Field>
        <Field label="Schlafen nach" hint="So lange darf der Server ohne Spieler laufen.">
          <select
            className="mc-select disabled:cursor-not-allowed disabled:opacity-60"
            value={minutes}
            disabled={!canEdit || !enabled}
            onChange={(e) => setMinutes(Number(e.target.value))}
          >
            {[...new Set([...MINUTES, minutes])].sort((a, b) => a - b).map((value) => (
              <option key={value} value={value}>{label(value)}</option>
            ))}
          </select>
        </Field>
      </div>

      <div className="mt-4">
        <InfoNote>
          Im Standby hält ein winziger Platzhalter die Serveradresse besetzt. In der Serverliste
          erscheint der Server als schlafend; wer beitreten will, bekommt kurz „Server startet“ zu
          sehen und kann nach etwa einer Minute erneut verbinden. Ist die Whitelist aktiv, können nur
          Spieler darauf (und Operatoren) den Server wecken. Läuft eine Vorgenerierung, bleibt er wach.
        </InfoNote>
      </div>

      {canEdit && (
        <div className="mt-4 flex justify-end">
          <Button variant="primary" icon={<Save size={15} />} loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()}>
            Speichern
          </Button>
        </div>
      )}
    </Panel>
  );
}
