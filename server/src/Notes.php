<?php
declare(strict_types=1);
namespace Notentica;
final class Notes {
    public function __construct(private Database $db,private int $owner) {}
    private function text(array $a,string $key,int $max=4096): string {
        $v=$a[$key]??'';if(!is_string($v)||strlen($v)>$max||!mb_check_encoding($v,'UTF-8'))throw new Problem('Некорректное поле: '.$key);return $v;
    }
    private function id(array $a,string $key='id'): int { $v=$a[$key]??null;if(!is_int($v)||$v<1)throw new Problem('Некорректный идентификатор.');return $v; }
    private function flag(array $a,string $key): int {if(!is_bool($a[$key]??null))throw new Problem('Некорректный параметр.');return $a[$key]?1:0;}
    private function folder(int $id): void {
        if(!$this->db->query('SELECT id FROM nt_folders WHERE id=? AND user_id=?',[$id,$this->owner])->fetchColumn())throw new Problem('Папка не найдена.',404);
    }
    private function note(int $id): array {
        $n=$this->db->query('SELECT * FROM nt_notes WHERE id=? AND user_id=?',[$id,$this->owner])->fetch();
        if(!$n)throw new Problem('Заметка не найдена.',404);return $n;
    }
    private function revision(array $note,array $a): array {
        // Only explicit null requests the archived body. The web import keeps no separate title.
        if(array_key_exists('revision',$a) && $a['revision']===null){
            if($note['original_html']==='')throw new Problem('У этой заметки нет сохранённого оригинала из архива.',404);
            return ['title'=>$note['title'],'html'=>$note['original_html']];
        }
        return History::load($this->db,$note,$this->id($a,'revision'));
    }
    private function version(string $old='0'): string { return (string)max((int)(microtime(true)*1000000)*1000,(int)$old+1); }
    private function mutate(array $a,callable $change,bool $revision=false,mixed $group=null): string {
        return $this->db->transaction(function()use($a,$change,$revision,$group){
            $n=$this->note($this->id($a));
            if($n['version']!==$this->text($a,'expected',32))throw new Problem('Заметка уже изменилась в другом окне. Несохранённый текст оставлен в редакторе.',409,'note_conflict');
            $next=$change($n);$v=$this->version($n['version']);
            $q=$this->db->query('UPDATE nt_notes SET title=?,html=?,plain_text=?,folder_id=?,deleted=?,pinned=?,version=? WHERE id=? AND user_id=? AND version=?',[$next['title'],$next['html'],$next['plain_text'],$next['folder_id'],$next['deleted'],$next['pinned'],$v,$n['id'],$this->owner,$n['version']]);
            if($q->rowCount()!==1)throw new Problem('Заметка уже изменилась в другом окне.',409,'note_conflict');
            if($revision && ($n['html']!==$next['html']||$n['title']!==$next['title']))History::record($this->db,$n,$next,$v,$group);
            return $v;
        });
    }
    public function call(string $cmd,array $a): mixed {
        switch($cmd){
            case 'list_folders':
                $rows=$this->db->query('SELECT f.id,f.name,f.pinned,(SELECT COUNT(*) FROM nt_notes n WHERE n.folder_id=f.id AND n.user_id=f.user_id AND n.deleted=0) AS notes FROM nt_folders f WHERE f.user_id=? ORDER BY f.pinned DESC,f.id',[$this->owner])->fetchAll();
                foreach($rows as &$r){$r['id']=(int)$r['id'];$r['notes']=(int)$r['notes'];$r['pinned']=(bool)$r['pinned'];}return $rows;
            case 'list_notes': case 'search_notes':
                $sql='SELECT n.id,n.title,n.version,f.name AS folder,n.folder_id,n.deleted,n.pinned,SUBSTR(n.plain_text,1,160) AS plain FROM nt_notes n JOIN nt_folders f ON f.id=n.folder_id AND f.user_id=n.user_id WHERE n.user_id=?';$args=[$this->owner];
                if($cmd==='search_notes'){
                    $sql.=' AND n.deleted=?';$args[]=$this->flag($a,'trash');
                    if(($a['folder']??null)!==null){$sql.=' AND n.folder_id=?';$args[]=$this->id($a,'folder');}
                    $term=mb_strtolower(trim($this->text($a,'term')),'UTF-8');
                    if($term!==''){
                        // Both drivers search a normalized plain-text field; no wildcard semantics.
                        if($this->db->driver==='sqlite')$this->db->pdo->sqliteCreateFunction('nt_lower',fn($s)=>mb_strtolower($s,'UTF-8'),1);
                        $lower=$this->db->driver==='sqlite'?'nt_lower':'LOWER';
                        $sql.=" AND (INSTR($lower(n.title),?)>0 OR INSTR($lower(n.plain_text),?)>0)";$args[]=$term;$args[]=$term;
                    }
                }
                $sql.=' ORDER BY n.pinned DESC,f.pinned DESC,f.id,n.id DESC';
                if($cmd==='search_notes'){$offset=$a['offset']??0;if(!is_int($offset)||$offset<0||$offset>1000000)throw new Problem('Некорректная страница поиска.');$sql.=' LIMIT 100 OFFSET '.$offset;}
                $rows=$this->db->query($sql,$args)->fetchAll();foreach($rows as &$r){$r['id']=(int)$r['id'];$r['folder_id']=(int)$r['folder_id'];$r['deleted']=(bool)$r['deleted'];$r['pinned']=(bool)$r['pinned'];}return $rows;
            case 'load_note':
                $n=$this->note($this->id($a));return ['id'=>(int)$n['id'],'folder_id'=>(int)$n['folder_id'],'title'=>$n['title'],'html'=>$n['html'],'original'=>$n['original_html'],'version'=>$n['version'],'deleted'=>(bool)$n['deleted']];
            case 'create_folder':case 'rename_folder':
                $name=trim($this->text($a,'name',255));if($name==='')throw new Problem('Введите название папки.');
                if($cmd==='create_folder'){$this->db->query('INSERT INTO nt_folders(user_id,uuid,name) VALUES (?,?,?)',[$this->owner,bin2hex(random_bytes(16)),$name]);return (int)$this->db->pdo->lastInsertId();}
                $id=$this->id($a);$this->folder($id);$this->db->query('UPDATE nt_folders SET name=? WHERE id=? AND user_id=?',[$name,$id,$this->owner]);return null;
            case 'pin_folder':
                $id=$this->id($a);$this->folder($id);$this->db->query('UPDATE nt_folders SET pinned=? WHERE id=? AND user_id=?',[$this->flag($a,'pinned'),$id,$this->owner]);return null;
            case 'delete_empty_folder':
                return $this->db->transaction(function()use($a){$id=$this->id($a);$this->folder($id);
                    if($this->db->query('SELECT COUNT(*) FROM nt_notes WHERE folder_id=? AND user_id=?',[$id,$this->owner])->fetchColumn()>0)throw new Problem('Папка содержит заметки, включая корзину.');
                    $this->db->query('DELETE FROM nt_folders WHERE id=? AND user_id=?',[$id,$this->owner]);return null;});
            case 'new_note':
                return $this->db->transaction(function()use($a){$folder=$a['folderId']??null;
                    if($folder===null){$folder=$this->db->query('SELECT id FROM nt_folders WHERE user_id=? ORDER BY id LIMIT 1',[$this->owner])->fetchColumn();if(!$folder)$folder=$this->call('create_folder',['name'=>'Мои заметки']);$folder=(int)$folder;}
                    if(!is_int($folder))throw new Problem('Некорректная папка.');$this->folder($folder);
                    $this->db->query('INSERT INTO nt_notes(user_id,uuid,folder_id,title,html,original_html,plain_text,version) VALUES (?,?,?,?,?,?,?,?)',[$this->owner,bin2hex(random_bytes(16)),$folder,'Новая заметка','','','',$this->version()]);return (int)$this->db->pdo->lastInsertId();});
            case 'save_note':return $this->mutate($a,function($n)use($a){if($n['deleted'])throw new Problem('Восстановите заметку из корзины.');$n['title']=$this->text($a,'title');$n['html']=$this->text($a,'html',32*1024*1024);$n['plain_text']=$this->text($a,'plain',32*1024*1024);return $n;},true,$a['historyGroup']??null);
            case 'rename_note':return $this->mutate($a,function($n)use($a){$n['title']=$this->text($a,'title');return $n;},true);
            case 'move_note':return $this->mutate($a,function($n)use($a){$id=$this->id($a,'folderId');$this->folder($id);$n['folder_id']=$id;return $n;});
            case 'pin_note':case 'set_deleted':return $this->mutate($a,function($n)use($a,$cmd){$key=$cmd==='pin_note'?'pinned':'deleted';$n[$key]=$this->flag($a,$key);return $n;});
            case 'list_revisions':
                $id=$this->id($a);$this->note($id);return $this->db->query('SELECT id,title,saved_at FROM nt_revisions WHERE user_id=? AND note_id=? ORDER BY id DESC',[$this->owner,$id])->fetchAll();
            case 'load_revision':
                return $this->db->transaction(fn()=>$this->revision($this->note($this->id($a)),$a));
            case 'restore_revision':return $this->mutate($a,function($n)use($a){if($n['deleted'])throw new Problem('Сначала восстановите заметку из корзины.',409);$r=$this->revision($n,$a);$n['title']=$r['title'];$n['html']=$r['html'];$n['plain_text']=html_entity_decode(strip_tags($r['html']),ENT_QUOTES|ENT_HTML5,'UTF-8');return $n;},true);
            case 'unindexed_notes':return [];
            default:throw new Problem('Эта функция недоступна в веб-версии.',501);
        }
    }
}
