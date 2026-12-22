import { ConflictSheet } from './components/SyncSection';
import { ContentProvider } from './data';
import { useRoute } from './route';
import { Home } from './screens/Home';
import { Lessons } from './screens/Lessons';
import { Reading } from './screens/Reading';
import { Reports } from './screens/Reports';
import { RuleDetail, Rules } from './screens/Rules';
import { SessionScreen } from './screens/SessionScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { Stats } from './screens/Stats';

const TABS = [
  ['', 'Domov'],
  ['lekcie', 'Lekcie'],
  ['citanie', 'Čítanie'],
  ['pravidla', 'Pravidlá'],
  ['statistika', 'Štatistika'],
] as const;

function Screen({ route }: { route: string[] }) {
  const [screen = '', param] = route;
  switch (screen) {
    case 'lekcie':
      return <Lessons />;
    case 'citanie':
      return <Reading key={param} textId={param} />;
    case 'pravidla':
      return param ? <RuleDetail key={param} ruleId={param} /> : <Rules />;
    case 'statistika':
      return <Stats />;
    case 'spravy':
      return <Reports name={param} />;
    case 'nastavenia':
      return <SettingsScreen />;
    default:
      return <Home />;
  }
}

export function App() {
  const route = useRoute();
  const screen = route[0] ?? '';
  return (
    <ContentProvider>
      {screen === 'relacia' ? (
        <SessionScreen />
      ) : (
        <>
          <Screen route={route} />
          <nav className="tabs" aria-label="Hlavné menu">
            {TABS.map(([path, label]) => (
              <a key={path} href={`#/${path}`} aria-current={screen === path ? 'page' : undefined}>
                {label}
              </a>
            ))}
          </nav>
        </>
      )}
      {screen !== 'relacia' && <ConflictSheet />}
    </ContentProvider>
  );
}
