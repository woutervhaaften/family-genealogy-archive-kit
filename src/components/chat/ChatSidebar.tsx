import React, { useMemo, useState } from 'react';
import {
  Check,
  Loader2,
  MessageSquare,
  PanelLeftClose,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { SavedConversationSummary } from './types';

interface ChatSidebarProps {
  conversations: SavedConversationSummary[];
  activeConversationId: string;
  loadingHistory: boolean;
  lang: 'nl' | 'en';
  mobileOpen: boolean;
  desktopOpen: boolean;
  onCloseMobile: () => void;
  onToggleDesktop: () => void;
  onNewChat: () => void;
  onSelectConversation: (id: string) => void;
  onRenameConversation: (id: string, newTitle: string) => Promise<void> | void;
  onDeleteConversation: (id: string) => Promise<void> | void;
}

type DateBucket = 'today' | 'yesterday' | 'week' | 'older';

function bucketForDate(iso: string): DateBucket {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'older';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;
  const startOfWeek = startOfToday - 6 * 86_400_000;
  const t = d.getTime();
  if (t >= startOfToday) return 'today';
  if (t >= startOfYesterday) return 'yesterday';
  if (t >= startOfWeek) return 'week';
  return 'older';
}

function bucketLabel(bucket: DateBucket, lang: 'nl' | 'en'): string {
  if (bucket === 'today') return lang === 'nl' ? 'Vandaag' : 'Today';
  if (bucket === 'yesterday') return lang === 'nl' ? 'Gisteren' : 'Yesterday';
  if (bucket === 'week') return lang === 'nl' ? 'Afgelopen 7 dagen' : 'Previous 7 days';
  return lang === 'nl' ? 'Ouder' : 'Older';
}

export const ChatSidebar: React.FC<ChatSidebarProps> = ({
  conversations,
  activeConversationId,
  loadingHistory,
  lang,
  mobileOpen,
  desktopOpen,
  onCloseMobile,
  onToggleDesktop,
  onNewChat,
  onSelectConversation,
  onRenameConversation,
  onDeleteConversation,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');

  const safeConversations = conversations ?? [];

  const grouped = useMemo(() => {
    const order: DateBucket[] = ['today', 'yesterday', 'week', 'older'];
    const map: Record<DateBucket, SavedConversationSummary[]> = {
      today: [],
      yesterday: [],
      week: [],
      older: [],
    };
    for (const c of safeConversations) {
      map[bucketForDate(c.updated_at)].push(c);
    }
    return order
      .map((bucket) => ({ bucket, items: map[bucket] }))
      .filter((g) => g.items.length > 0);
  }, [safeConversations]);

  const startRename = (conv: SavedConversationSummary, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingId(conv.id);
    setDraftTitle(conv.title || '');
  };

  const commitRename = async (id: string) => {
    const trimmed = draftTitle.trim();
    setEditingId(null);
    if (!trimmed) return;
    await onRenameConversation(id, trimmed);
  };

  const sidebarBody = (isMobileDrawer: boolean) => (
    <div className="flex flex-col h-full bg-[#F3F1EB] text-[#1C1A17] select-none">
      {/* Top Row: New Chat + Collapse */}
      <div className="flex items-center justify-between gap-1.5 h-14 px-3 border-b border-[#E6E2D8] shrink-0">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            if (isMobileDrawer) onCloseMobile();
          }}
          className="flex-1 flex items-center gap-2 px-3 py-2 rounded-xl bg-white hover:bg-[#FAF9F5] border border-[#E2DDD2] text-[#1C1A17] text-[13px] font-medium shadow-[0_1px_2px_rgba(28,25,20,0.04)] transition-colors"
        >
          <Plus className="w-4 h-4 text-[#B8633C] shrink-0" />
          <span className="truncate">{lang === 'nl' ? 'Nieuwe chat' : 'New chat'}</span>
        </button>

        <button
          type="button"
          onClick={isMobileDrawer ? onCloseMobile : onToggleDesktop}
          title={lang === 'nl' ? 'Zijbalk inklappen' : 'Collapse sidebar'}
          aria-label={lang === 'nl' ? 'Zijbalk inklappen' : 'Collapse sidebar'}
          className="p-2 rounded-xl text-[#6E685F] hover:text-[#1C1A17] hover:bg-[#E8E4DA] transition-colors shrink-0"
        >
          {isMobileDrawer ? <X className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
        </button>
      </div>

      {/* Chronological Conversation List */}
      <div className="flex-1 overflow-y-auto px-2 py-2.5 space-y-4">
        {loadingHistory && safeConversations.length === 0 ? (
          <div className="flex items-center justify-center py-10 gap-2 text-[12px] text-[#7D776D]">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#B8633C]" />
            <span>{lang === 'nl' ? 'Laden…' : 'Loading…'}</span>
          </div>
        ) : safeConversations.length === 0 ? (
          <div className="px-3 py-8 text-center">
            <MessageSquare className="w-6 h-6 text-[#C4BDB1] mx-auto mb-2" />
            <p className="text-[12.5px] font-medium text-[#4A453D]">
              {lang === 'nl' ? 'Nog geen gesprekken' : 'No chats yet'}
            </p>
            <p className="text-[11.5px] text-[#847E73] mt-1 leading-relaxed">
              {lang === 'nl'
                ? 'Je gesprekken met de archivaris verschijnen hier.'
                : 'Your chats with the archivist will appear here.'}
            </p>
          </div>
        ) : (
          grouped.map(({ bucket, items }) => (
            <div key={bucket} className="space-y-0.5">
              <div className="px-2.5 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[#8C867B]">
                {bucketLabel(bucket, lang)}
              </div>
              {items.map((conv) => {
                const isActive = conv.id === activeConversationId;
                const isEditing = editingId === conv.id;

                return (
                  <div
                    key={conv.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      if (isEditing) return;
                      onSelectConversation(conv.id);
                      if (isMobileDrawer) onCloseMobile();
                    }}
                    onKeyDown={(e) => {
                      if (isEditing) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectConversation(conv.id);
                        if (isMobileDrawer) onCloseMobile();
                      }
                    }}
                    className={`group relative flex items-center justify-between gap-1.5 rounded-xl text-[13px] cursor-pointer transition-colors ${
                      isMobileDrawer ? 'min-h-11 pl-2.5 pr-1 py-1' : 'px-2.5 py-2'
                    } ${
                      isActive
                        ? 'bg-[#E6E2D7] text-[#151310] font-medium'
                        : 'text-[#3D3831] hover:bg-[#EAE6DC]/75'
                    }`}
                  >
                    {isEditing ? (
                      <div
                        className="flex items-center gap-1 w-full"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="text"
                          value={draftTitle}
                          autoFocus
                          onChange={(e) => setDraftTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void commitRename(conv.id);
                            } else if (e.key === 'Escape') {
                              setEditingId(null);
                            }
                          }}
                          className="flex-1 min-w-0 px-2 py-0.5 text-[12.5px] rounded-md bg-white border border-[#C9C1B4] text-[#1C1A17] focus:outline-none focus:border-[#1F514C]"
                        />
                        <button
                          type="button"
                          onClick={() => void commitRename(conv.id)}
                          aria-label={lang === 'nl' ? 'Opslaan' : 'Save'}
                          className="p-1 rounded-md text-[#1F514C] hover:bg-white/80"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          aria-label={lang === 'nl' ? 'Annuleren' : 'Cancel'}
                          className="p-1 rounded-md text-[#7B756A] hover:bg-white/80"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <span title={conv.title || undefined} className="truncate flex-1 leading-snug">
                          {conv.title || (lang === 'nl' ? 'Gesprek met de archivaris' : 'Chat with the archivist')}
                        </span>
                        <div
                          className={`flex items-center gap-0.5 shrink-0 transition-opacity ${
                            isActive
                              ? 'opacity-100'
                              : // Zero width until hover/focus, so idle titles use the full row (still tabbable)
                                'opacity-80 md:w-0 md:overflow-hidden md:opacity-0 md:group-hover:w-auto md:group-hover:opacity-100 md:group-focus-within:w-auto md:group-focus-within:opacity-100'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={(e) => startRename(conv, e)}
                            title={lang === 'nl' ? 'Hernoemen' : 'Rename'}
                            aria-label={lang === 'nl' ? 'Hernoemen' : 'Rename'}
                            className={`${isMobileDrawer ? 'p-2.5' : 'p-1'} rounded-md text-[#7D776D] hover:text-[#1C1A17] hover:bg-white/70 transition-colors`}
                          >
                            <Pencil className={isMobileDrawer ? 'w-3.5 h-3.5' : 'w-3 h-3'} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onDeleteConversation(conv.id);
                            }}
                            title={lang === 'nl' ? 'Verwijderen' : 'Delete'}
                            aria-label={lang === 'nl' ? 'Verwijderen' : 'Delete'}
                            className={`${isMobileDrawer ? 'p-2.5' : 'p-1'} rounded-md text-[#7D776D] hover:text-[#B43D24] hover:bg-[#FDF1EE] transition-colors`}
                          >
                            <Trash2 className={isMobileDrawer ? 'w-3.5 h-3.5' : 'w-3 h-3'} />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop collapsible left rail */}
      {desktopOpen && (
        <aside
          aria-label={lang === 'nl' ? 'Chatgeschiedenis' : 'Chat history'}
          className="hidden md:flex md:flex-col w-[248px] shrink-0 border-r border-[#E6E2D8] h-full overflow-hidden"
        >
          {sidebarBody(false)}
        </aside>
      )}

      {/* Mobile slide-over drawer from the left */}
      {mobileOpen && (
        <div className="md:hidden fixed inset-0 z-[70] flex">
          <div
            onClick={onCloseMobile}
            className="fixed inset-0 bg-black/30 backdrop-blur-[1px]"
            aria-hidden="true"
          />
          <aside
            aria-label={lang === 'nl' ? 'Chatgeschiedenis' : 'Chat history'}
            className="relative z-10 w-[312px] max-w-[84vw] h-full shadow-2xl border-r border-[#E6E2D8]"
          >
            {sidebarBody(true)}
          </aside>
        </div>
      )}
    </>
  );
};
