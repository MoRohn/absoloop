import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LaunchModal, type LaunchRequest } from './LaunchModal';

/** Separate from Resume and Extend, even when the previous loop is still visible. */
export function MissionInput({ request, darkMode, onStarted }: {
  request: LaunchRequest;
  darkMode: boolean;
  onStarted: () => void;
}) {
  const [objective, setObjective] = useState(request.objective);
  const [review, setReview] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const ready = Boolean(objective.trim());

  const back = () => {
    setReview(false);
    input.current?.focus();
  };

  return (
    <form
      className={`mission-input${darkMode ? '' : ' mission-input-light'}`}
      onSubmit={e => {
        e.preventDefault();
        if (ready && !review) setReview(true);
      }}
    >
      <div className="mission-heading">
        <label htmlFor="mission-objective">
          {request.previousLoopId ? 'New mission objective' : 'Mission objective'}
        </label>
        <span title={request.projectPath}>Project · {request.projectFolder}</span>
      </div>
      <textarea
        id="mission-objective"
        ref={input}
        autoFocus={Boolean(request.resetId && !request.previousLoopId)}
        rows={2}
        required
        placeholder="What should AbsoLoop accomplish in this loop?"
        value={objective}
        onChange={e => setObjective(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.stopPropagation();
            if (ready) setReview(true);
          }
        }}
      />
      <button type="submit" disabled={!ready} aria-haspopup="dialog">
        Review mission <span aria-hidden="true">→</span>
      </button>
      {review && createPortal(
        <LaunchModal
          darkMode={darkMode}
          launch={{ status: 'review', request: { ...request, objective } }}
          dashboard={{ back, onStarted }}
        />,
        document.body,
      )}
    </form>
  );
}
