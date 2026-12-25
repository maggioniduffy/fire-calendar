import { useEffect, useMemo, useRef, useState } from "react";
import { saveBlob } from "../api/download";
import { regionInfo } from "../api/staticData";
import { CARD_HEIGHT, CARD_WIDTH, renderCard } from "../card/draw";
import { buildCardModel, type CardModel } from "../card/model";
import { areaName } from "../state/areaName";
import { usePrefs, useT } from "../state/prefs";
import { useSelection } from "../state/SelectionContext";
import type { Area } from "../state/selection";

/** Id in the file name. Custom areas are all "custom": no coordinates or location leave the browser. */
const areaId = (area: Area) => (area.kind === "region" ? area.id : area.kind === "preset" ? area.id : "custom");

function CardDialog({ card, name, onClose }: { card: CardModel; name: string; onClose: () => void }) {
  const t = useT();
  const { theme, lang } = usePrefs();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [image, setImage] = useState<{ file: File; url: string } | "error" | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  useEffect(() => {
    let url: string | null = null;
    let gone = false;
    renderCard(card, theme, lang)
      .then((blob) => {
        if (gone) return;
        url = URL.createObjectURL(blob);
        setImage({ file: new File([blob], name, { type: "image/png" }), url });
      })
      .catch(() => {
        if (!gone) setImage("error");
      });
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [card, theme, lang, name]);

  const ready = image !== null && image !== "error" ? image : null;
  const canShare = ready !== null && typeof navigator.share === "function" && (navigator.canShare?.({ files: [ready.file] }) ?? false);

  return (
    <dialog ref={dialogRef} className="settings-dialog card-dialog" aria-labelledby="card-dialog-title" onClose={onClose} data-testid="card-dialog">
      <div className="settings-heading">
        <h2 className="card-title" id="card-dialog-title">{t.card.title}</h2>
        <button className="dialog-close" type="button" aria-label={t.card.close} onClick={() => dialogRef.current?.close()} data-testid="card-close">
          <span aria-hidden="true">×</span>
        </button>
      </div>
      {ready ? (
        <img className="card-preview" src={ready.url} alt={card.alt} width={CARD_WIDTH} height={CARD_HEIGHT} data-testid="card-preview" />
      ) : (
        <p className="muted" role="status">{image === "error" ? t.card.error : t.card.drawing}</p>
      )}
      <div className="actions">
        <button type="button" className="btn primary" disabled={!ready} data-testid="card-download" onClick={() => ready && saveBlob(ready.file, name)}>
          {t.card.save}
        </button>
        {canShare && (
          <button
            type="button"
            className="btn"
            data-testid="card-share"
            // Closing the share sheet rejects: nothing to report.
            onClick={() => void navigator.share({ files: [ready.file] }).catch(() => undefined)}
          >
            {t.card.share}
          </button>
        )}
      </div>
    </dialog>
  );
}

/** Shareable card of the selected area and month (SA8.8), drawn from the data already on screen. */
export function ShareCard() {
  const t = useT();
  const { lang } = usePrefs();
  const { state, data } = useSelection();
  const [open, setOpen] = useState(false);
  const ready = data.status === "ready" && !data.statsPending ? data : null;

  const card = useMemo(() => {
    if (!open || !ready) return null;
    const region = state.area.kind === "region" ? regionInfo(state.area.id) : null;
    const province = region?.province_id ? regionInfo(region.province_id)?.name : null;
    const custom = state.area.kind === "circle" || state.area.kind === "polygon";
    const own = custom ? t.card.customArea : areaName(state.area, t);
    return buildCardModel({
      calendar: ready.calendar,
      stats: ready.stats,
      scale: state.scale,
      areaName: province ? `${own}, ${province}` : own,
      boundaries: region !== null,
      lang,
      t,
    });
  }, [open, ready, state.area, state.scale, lang, t]);

  return (
    <>
      <div className="actions">
        <button type="button" className="btn" disabled={!ready} data-testid="card-open" onClick={() => setOpen(true)}>
          {t.card.button}
        </button>
      </div>
      {card && <CardDialog card={card} name={`firecal_card_${areaId(state.area)}_${card.ym ?? "no-month"}.png`} onClose={() => setOpen(false)} />}
    </>
  );
}
