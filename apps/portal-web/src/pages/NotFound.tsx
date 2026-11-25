import { Link } from 'react-router';
import { EmptyState, usePageTitle } from '../ui/common';

export function NotFound() {
  usePageTitle('Page not found');
  return (
    <>
      <div className="page-head">
        <h1 tabIndex={-1}>Page not found</h1>
      </div>
      <div className="card">
        <EmptyState
          icon="info"
          title="There’s nothing at this address"
          text="The link may be old, or the item may have been deleted."
          action={
            <Link className="btn btn-secondary btn-sm" to="/overview">
              Go to the overview
            </Link>
          }
        />
      </div>
    </>
  );
}

export function NotAllowed() {
  usePageTitle('Not available');
  return (
    <>
      <div className="page-head">
        <h1 tabIndex={-1}>Not available for your role</h1>
      </div>
      <div className="card">
        <EmptyState
          icon="lock"
          title="Your role can’t open this page"
          text="Compliance members handle deletion requests without seeing leads or offers; Staff members don’t handle deletion requests. Ask your business Owner if you need a different role."
          action={
            <Link className="btn btn-secondary btn-sm" to="/overview">
              Go to the overview
            </Link>
          }
        />
      </div>
    </>
  );
}
