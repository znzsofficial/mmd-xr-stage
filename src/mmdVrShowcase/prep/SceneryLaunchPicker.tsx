import { useState } from 'react';
import { useLanguageStore } from '../../languageStore';
import { resolveScenery, type SceneryId } from '../scenery/catalog';
import { SceneryOptions } from '../scenery/SceneryOptions';
import { PrepIcon } from './PrepIcon';
import classroom from './classroom-window.webp';
import arcade from './previews/arcade.webp';
import astralCourt from './previews/astral-court.webp';
import clinic from './previews/clinic.webp';
import chapel from './previews/dawn-chapel.webp';
import liveHouse from './previews/live-house.webp';
import medievalChamber from './previews/medieval-chamber.webp';
import glassPlanet from './previews/opal-planetoid.webp';
import pool from './previews/pool-terrace.webp';
import qinhuai from './previews/qinhuai.webp';
import seasideTerminus from './previews/seaside-terminus.webp';
import floor from './previews/studio-floor.webp';
import weddingCourt from './previews/wedding-courtyard.webp';

// Verified empty-set stills. Rooms without one keep the same native picker.
const previews: Partial<Record<SceneryId, string>> = {
  arcadeHall: arcade, astralCourt, chapel, classroom, clinic, floor, glassPlanet,
  liveHouse, medievalChamber, pool, qinhuai, seasideTerminus, weddingCourt,
};

export function SceneryLaunchPicker({ scenery, onChange }: { scenery: SceneryId; onChange: (scenery: SceneryId) => void }) {
  const t = useLanguageStore(state => state.t);
  const [failedPreview, setFailedPreview] = useState<string>();
  const preview = previews[scenery];
  const visiblePreview = preview === failedPreview ? undefined : preview;

  return (
    <label className={`stage-first-room${visiblePreview ? ' has-preview' : ''}`} data-scenery={scenery}>
      {visiblePreview && <img className="stage-scenery-image" key={visiblePreview} src={visiblePreview} alt="" decoding="async" onError={() => setFailedPreview(visiblePreview)} />}
      <span className="stage-scenery-field">
        <span className="stage-scenery-label"><PrepIcon name="window" />{t('mmdVrPrepScenery')}</span>
        <select className="stage-select" value={scenery} onChange={event => onChange(resolveScenery(event.target.value))}>
          <SceneryOptions current={scenery} />
        </select>
      </span>
    </label>
  );
}
