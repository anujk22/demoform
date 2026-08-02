import { Button, EmptyState } from './components/ui';
import { EditorPage } from './pages/EditorPage';
import { GeneratingPage } from './pages/GeneratingPage';
import { LandingPage } from './pages/LandingPage';
import { NewProjectPage } from './pages/NewProjectPage';
import { SceneReviewPage } from './pages/SceneReviewPage';
import { WatchPage } from './pages/WatchPage';
import { FileQuestion } from 'lucide-react';
import { Link, usePathname } from './router';

export default function App() {
  const path = usePathname();
  if (path === '/') return <LandingPage />;
  if (path === '/new') return <NewProjectPage />;
  if (/^\/projects\/[^/]+\/review$/.test(path)) return <SceneReviewPage />;
  if (/^\/projects\/[^/]+\/generating$/.test(path)) return <GeneratingPage />;
  if (/^\/projects\/[^/]+$/.test(path)) return <EditorPage />;
  if (/^\/p\/[^/]+\/watch$/.test(path)) return <WatchPage />;
  return <EmptyState icon={<FileQuestion />} title="Page not found" detail="This Demoform route does not exist." action={<Link to="/"><Button>Return home</Button></Link>} />;
}
