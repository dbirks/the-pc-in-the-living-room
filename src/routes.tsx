import { createBrowserRouter } from 'react-router';
import Shelf from './child/Shelf';
import PlayScreen from './child/PlayScreen';
import Setup from './admin/Setup';
import Login from './admin/Login';
import AdminLayout from './admin/AdminLayout';
import Library from './admin/Library';
import AddGames from './admin/AddGames';
import InstallProgress from './admin/InstallProgress';
import Saves from './admin/Saves';
import Storage from './admin/Storage';
import Diagnostics from './admin/Diagnostics';
import Settings from './admin/Settings';
import Gallery from './ui/Gallery';

// Route table (owned by the orchestrator). Screens live in src/child and src/admin.
// AdminLayout renders <Outlet/> for its children and handles the lock redirect.
export const router = createBrowserRouter([
  { path: '/', element: <Shelf /> },
  { path: '/play/:gameId', element: <PlayScreen /> },
  { path: '/setup', element: <Setup /> },
  { path: '/dev/ui', element: <Gallery /> },
  { path: '/admin/login', element: <Login /> },
  {
    path: '/admin',
    element: <AdminLayout />,
    children: [
      { index: true, element: <Library /> },
      { path: 'library', element: <Library /> },
      { path: 'add', element: <AddGames /> },
      { path: 'install/:gameId', element: <InstallProgress /> },
      { path: 'saves', element: <Saves /> },
      { path: 'storage', element: <Storage /> },
      { path: 'diagnostics', element: <Diagnostics /> },
      { path: 'settings', element: <Settings /> },
    ],
  },
]);
