import React from 'react';
import EditorModal from './EditorModal';

export default function EditorMobilePanel({ title, children, onClose, busy = false }: { title: string; children: React.ReactNode; onClose(): void; busy?: boolean }) {
  return <EditorModal sheet title={title} closeLabel={'Fechar ' + title.toLocaleLowerCase('pt-BR')} doneLabel="Voltar à página" footerText="As alterações ficam no trabalho atual." busy={busy} onClose={onClose}>{children}</EditorModal>;
}
