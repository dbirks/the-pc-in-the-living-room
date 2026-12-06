import { createBrowserRouter, useParams } from 'react-router';

// Placeholder screens. Each is replaced by the owning worker (child/ admin/ runtime/).

function ChildHome() {
  return (
    <div data-testid="child-home">
      <h1>Retro Learning</h1>
      <p>Your game library will appear here.</p>
    </div>
  );
}

function PlayScreen() {
  const { gameId } = useParams<{ gameId: string }>();
  return (
    <div data-testid="play-screen">
      <h1>Playing: {gameId}</h1>
    </div>
  );
}

function SetupScreen() {
  return (
    <div data-testid="setup-screen">
      <h1>Setup</h1>
    </div>
  );
}

function AdminScreen() {
  return (
    <div data-testid="admin-screen">
      <h1>Admin</h1>
    </div>
  );
}

export const router = createBrowserRouter([
  { path: '/', element: <ChildHome /> },
  { path: '/play/:gameId', element: <PlayScreen /> },
  { path: '/setup', element: <SetupScreen /> },
  { path: '/admin/*', element: <AdminScreen /> },
]);
