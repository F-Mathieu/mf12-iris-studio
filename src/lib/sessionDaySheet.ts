/** Fiche « journée séance » — document INTERNE à imprimer la veille (pas de coût ni de marge). */
import { jsPDF } from 'jspdf';
import autoTable, { type RowInput } from 'jspdf-autotable';
import { eur } from './money';
import { fmtDate } from './format';
import { footer, GREY, header, INK, lastY, out, tableStyle, type Brand } from './pdf';
import type { SessionDay } from '../services/sessionDay';

const long = (d: string) => fmtDate(d, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

export function sessionDayPdf(brand: Brand, d: SessionDay, day: string | null = null): Uint8Array {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
  const W = doc.internal.pageSize.getWidth();
  const s = d.session;
  const date = day ?? s.date;
  header(doc, brand, 'Fiche de la journée', 'Document interne');
  doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.setTextColor(...INK);
  doc.text(s.name, 14, 41);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...GREY);
  const hours = s.start_time ? `${s.start_time}${s.end_time ? ` – ${s.end_time}` : ''}` : null;
  doc.text([date ? long(date) : null, hours, s.location, s.universe].filter(Boolean).join('  ·  '), 14, 47);
  const t = d.totals;
  doc.text([`${t.families} rendez-vous`, `${t.participants} participant(s)`, t.due_cents ? `reste dû ${eur(t.due_cents)}` : null, t.spotted_cents ? `repéré ${eur(t.spotted_cents)}` : null].filter(Boolean).join('  ·  '), W - 14, 47, { align: 'right' });

  const several = new Set(d.rows.map((r) => r.date)).size > 1;
  const body: RowInput[] = d.rows.map((r) => {
    const when = [several && r.date ? fmtDate(r.date, { weekday: 'short', day: 'numeric', month: 'short' }) : null, r.time ?? '—', r.duration ? `${r.duration} min` : null].filter(Boolean).join('\n');
    const client = [
      [r.first, r.family].filter(Boolean).join(' ') || r.family,
      r.phone,
      [r.tier ? `Fidélité ${r.tier}` : null, r.absences ? `${r.absences} absence(s)` : null, ...r.tags].filter(Boolean).join(' · ') || null,
    ].filter(Boolean).join('\n');
    const who = r.participants.length ? r.participants.join(', ') : '';
    const count = r.participants_count != null && r.participants_count !== r.participants.length ? `${r.participants_count} prévu(s)` : '';
    const notes = [r.reg_notes, r.family_notes && r.family_notes !== r.reg_notes ? `Fiche : ${r.family_notes}` : null].filter(Boolean).join('\n');
    const spotted = r.spotted.length ? r.spotted.map((x) => `${x.qty > 1 ? `${x.qty} × ` : ''}${x.name}`).join('\n') + (r.spotted_cents ? `\n≈ ${eur(r.spotted_cents)}` : '') : '';
    const due = r.due_cents ? eur(r.due_cents) : '—';
    return [when, client, [who, count].filter(Boolean).join('\n'), notes, spotted, { content: due, styles: r.due_cents ? { fontStyle: 'bold', textColor: [170, 40, 40] } : {} }, ''];
  });
  autoTable(doc, {
    ...tableStyle, startY: 53, margin: { left: 14, right: 14, top: 36 },
    head: [['Heure', 'Client', 'Participants', 'Notes', 'Produits repérés', { content: 'Reste dû', styles: { halign: 'right' } }, 'Fait']],
    body: body.length ? body : [[{ content: 'Aucun rendez-vous.', colSpan: 7, styles: { fontStyle: 'italic', textColor: GREY } }]],
    styles: { ...tableStyle.styles, fontSize: 8.5, cellPadding: 2, valign: 'top', overflow: 'linebreak' },
    columnStyles: { 0: { cellWidth: 20 }, 1: { cellWidth: 52 }, 2: { cellWidth: 38 }, 3: { cellWidth: 'auto' }, 4: { cellWidth: 58 }, 5: { cellWidth: 24, halign: 'right' }, 6: { cellWidth: 12 } },
    didDrawCell: (c) => {
      if (c.section === 'body' && c.column.index === 6 && d.rows.length) {
        doc.setDrawColor(...GREY); doc.setLineWidth(0.3); doc.rect(c.cell.x + 3.5, c.cell.y + 2.2, 4, 4);
      }
    },
  });
  const y = lastY(doc) + 6;
  if (y < doc.internal.pageSize.getHeight() - 20) {
    doc.setFont('helvetica', 'italic'); doc.setFontSize(7.5); doc.setTextColor(...GREY);
    doc.text('Reste dû : toutes les commandes validées du client. Produits repérés : brouillons de commande de cette séance. Document interne : ne pas remettre au client.', 14, y);
  }
  footer(doc, brand);
  return out(doc);
}
