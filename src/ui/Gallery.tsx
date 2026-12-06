import { BigButton } from './BigButton';
import { HomeButton } from './HomeButton';
import { ProgressBar } from './ProgressBar';
import { Tile } from './Tile';
import { Twinkle } from './Twinkle';
import { chime } from './sounds';
import { say } from './speech';
import './ui.css';

const TILES = [
  { title: 'Math Blaster' },
  { title: 'Putt-Putt' },
  {
    title: 'The Magic School Bus Explores the Human Body with Fun with Friction',
  },
];

/** Dev-only page (/dev/ui) showing every kid UI component in every variant. */
export default function Gallery() {
  const noop = () => undefined;
  const sayHello = () => say('Hello!');

  return (
    <div className="ui-gallery" data-testid="ui-gallery">
      <h1 className="ui-gallery__h1">Kid UI kit</h1>
      <p className="ui-gallery__lede">
        Every component and every variant. Buttons make a pop, tiles and buttons ignore mashing, and a tile says
        its own name when the pointer reaches it.
      </p>

      <section className="ui-gallery__section">
        <h2 className="ui-gallery__h2">Twinkle</h2>
        <div className="ui-gallery__row">
          <div>
            <Twinkle mood="happy" bounce />
            <p className="ui-gallery__caption">happy + bounce</p>
          </div>
          <div>
            <Twinkle mood="oops" />
            <p className="ui-gallery__caption">oops (needs a grown-up)</p>
          </div>
          <div>
            <Twinkle mood="sleepy" />
            <p className="ui-gallery__caption">sleepy (empty shelf)</p>
          </div>
          <div>
            <Twinkle wiggle />
            <p className="ui-gallery__caption">wiggle (idle nudge)</p>
          </div>
        </div>
      </section>

      <section className="ui-gallery__section">
        <h2 className="ui-gallery__h2">BigButton</h2>
        <div className="ui-gallery__row">
          <BigButton variant="go" icon="▶" onPress={noop} testId="gallery-go">
            Play
          </BigButton>
          <BigButton variant="primary" icon="🏠" onPress={noop} testId="gallery-primary">
            Home
          </BigButton>
          <BigButton variant="quiet" onPress={noop} testId="gallery-quiet">
            Maybe later
          </BigButton>
        </div>
        <div className="ui-gallery__row" style={{ marginTop: 24 }}>
          <BigButton variant="go" size="xl" icon="▶" onPress={noop} testId="gallery-go-xl">
            Keep going
          </BigButton>
          <BigButton variant="primary" onPress={chime} testId="gallery-chime">
            Ring the chime
          </BigButton>
        </div>
      </section>

      <section className="ui-gallery__section">
        <h2 className="ui-gallery__h2">Tiles</h2>
        <div className="ui-gallery__tiles">
          {TILES.map((tile) => (
            <Tile
              key={tile.title}
              title={tile.title}
              onPress={noop}
              onPeek={sayHello}
              testId={`gallery-tile-${tile.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 12)}`}
            />
          ))}
        </div>
      </section>

      <section className="ui-gallery__section">
        <h2 className="ui-gallery__h2">ProgressBar</h2>
        <div className="ui-gallery__stack">
          <ProgressBar value={0.35} label="Getting your game ready" />
          <ProgressBar value={null} label="Something is happening" />
        </div>
      </section>

      <section className="ui-gallery__section">
        <h2 className="ui-gallery__h2">HomeButton</h2>
        <p className="ui-gallery__caption">
          Fixed top-left of the screen (see the round house above) — 88 px, quiet until touched.
        </p>
        <HomeButton onPress={noop} />
      </section>
    </div>
  );
}
