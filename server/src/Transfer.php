<?php
declare(strict_types=1);
namespace Notentica;

/** Private, owner-scoped transfer jobs. Call under the same owner lock as Notes. */
final class Transfer {
    private const IMPORT_FOLDERS = 10_000;
    private const IMPORT_NOTES = 50_000;
    // HTML and JSON per note, plus the index, manifest and auxiliary files.
    private const IMPORT_ENTRIES = 2 * self::IMPORT_NOTES + 16;
    private const UPLOAD_MAX = 8 * 1024 * 1024 * 1024;
    private const TOTAL_MAX = 16 * 1024 * 1024 * 1024;
    private const RECORD_MAX = 128 * 1024 * 1024;
    private const NOTE_MAX = 32 * 1024 * 1024;
    private const TTL = 3600;
    private string $jobs;
    private string $scope;
    private string $backups;
    public function __construct(private Runtime $runtime,private Database $db,private array $user) {
        $generation=$db->query("SELECT value FROM nt_meta WHERE name='session-generation'")->fetchColumn();
        $this->scope=($generation?$generation.'-':'').$user['id'];
        $this->jobs=$runtime->data.'/jobs/'.$this->scope;$this->backups=$runtime->data.'/backups/'.$this->scope;
        foreach([$this->jobs,$this->backups] as $dir)if(!is_dir($dir)&&!mkdir($dir,0700,true))throw new Problem('Не удалось создать каталог передачи данных.',503);
        if(!class_exists(\ZipArchive::class))throw new Problem('Для архивов требуется расширение PHP zip.',503);
    }
    public function cleanup(): void {
        foreach(glob($this->jobs.'/*',GLOB_ONLYDIR)?:[] as $dir){
            if(!preg_match('/\A[a-f0-9]{32}\z/',basename($dir))||is_link($dir))continue;
            $state=$this->runtime->read('jobs/'.$this->scope.'/'.basename($dir).'/state');
            if(($state['expires']??filemtime($dir)+self::TTL)>time())continue;
            $this->removeJob($dir);
            $this->db->query('DELETE FROM nt_meta WHERE name=?',[$this->receiptKey(basename($dir))]);
        }
    }
    private function removeJob(string $dir): void {
        // Jobs contain only server-chosen flat filenames; ZIP paths are never extracted.
        foreach(glob($dir.'/*')?:[] as $file)if(is_file($file)||is_link($file))unlink($file);
        rmdir($dir);
    }
    private function create(string $kind): array {
        $this->cleanup();
        if(count(glob($this->jobs.'/*',GLOB_ONLYDIR)?:[])>=12)throw new Problem('Слишком много незавершённых передач. Повторите позже.',429);
        $id=bin2hex(random_bytes(16));mkdir($this->jobs.'/'.$id,0700);
        $s=['id'=>$id,'kind'=>$kind,'epoch'=>(int)$this->user['auth_epoch'],'expires'=>time()+self::TTL,'done'=>false];$this->put($s);return $s;
    }
    private function get(mixed $id,?string $kind=null): array {
        if(!is_string($id)||!preg_match('/\A[a-f0-9]{32}\z/',$id))throw new Problem('Передача не найдена.',404);
        $s=$this->runtime->read('jobs/'.$this->scope.'/'.$id.'/state');
        if(!$s||$s['expires']<time()||$s['epoch']!==(int)$this->user['auth_epoch']||($kind!==null&&$s['kind']!==$kind))throw new Problem('Передача не найдена или устарела.',404);
        return $s;
    }
    private function put(array $s): void {$this->runtime->write('jobs/'.$this->scope.'/'.$s['id'].'/state',$s);}
    private function file(array $s,string $name): string {return $this->jobs.'/'.$s['id'].'/'.$name;}
    private static function string(mixed $s,int $max): string {
        if(!is_string($s)||strlen($s)>$max||!mb_check_encoding($s,'UTF-8')||str_contains($s,"\0"))throw new Problem('Некорректный или слишком большой текст в архиве.');return $s;
    }
    private static function identifier(mixed $id): string {if(!is_int($id)&&!is_string($id))throw new Problem('Некорректный идентификатор в архиве.');$id=(string)$id;if(!preg_match('/\A[0-9]{1,20}\z/',$id))throw new Problem('Некорректный идентификатор в архиве.');return $id;}
    private function zip(string $path): \ZipArchive {
        $z=new \ZipArchive();if($z->open($path,\ZipArchive::CHECKCONS)!==true)throw new Problem('Не удалось открыть ZIP-архив.');
        try{
            if($z->numFiles>self::IMPORT_ENTRIES)throw new Problem('В архиве слишком много файлов.');$total=0;$seen=[];
            for($i=0;$i<$z->numFiles;$i++){
                $st=$z->statIndex($i);$name=$st['name'];
                if(isset($seen[$name])||str_contains($name,'\\')||str_contains($name,':')||preg_match('/[\x00-\x1f]/',$name)||str_starts_with($name,'/')||in_array('..',explode('/',$name),true)||in_array('.',explode('/',$name),true))throw new Problem('Недопустимый или повторяющийся путь в ZIP.');
                $seen[$name]=true;$total+=$st['size'];if($total>self::TOTAL_MAX)throw new Problem('Распакованный архив превышает лимит 16 ГиБ.');
                $z->getExternalAttributesIndex($i,$os,$attributes);if($os===\ZipArchive::OPSYS_UNIX&&(($attributes>>16)&0170000)===0120000)throw new Problem('Ссылки внутри ZIP запрещены.');
                if(($st['encryption_method']??0)!==0)throw new Problem('Архив с паролем не поддерживается.');
            }
            return $z;
        }catch(\Throwable $e){$z->close();throw $e;}
    }
    private function entry(\ZipArchive $z,string $name,int $limit): string {
        $f=$z->getStream($name);if(!$f)throw new Problem('В архиве отсутствует обязательный файл.');
        try{$b=stream_get_contents($f,$limit+1);if($b===false||strlen($b)>$limit)throw new Problem('Файл в архиве превышает лимит.');return $b;}finally{fclose($f);}
    }
    private static function json(string $s): array {try{$v=json_decode($s,true,64,JSON_THROW_ON_ERROR);}catch(\JsonException){throw new Problem('Некорректный JSON в архиве.');}if(!is_array($v))throw new Problem('Некорректная структура архива.');return $v;}
    private static function write($f,string $bytes): void {if(fwrite($f,$bytes)!==strlen($bytes))throw new Problem('Недостаточно места для архива.',503);}
    private function manifest(\ZipArchive $z,string $format): array {
        $limit=$format==='notentica-export'?32*1024*1024:4*1024*1024;
        $m=self::json($this->entry($z,'manifest.json',$limit));if(($m['format']??null)!==$format||!in_array($m['version']??null,$format==='notentica-web-backup'?[1,2]:[1],true))throw new Problem('Этот формат архива не поддерживается.');return $m;
    }
    private const PART = 1024 * 1024;
    private function space(int $bytes): void {
        $free=disk_free_space($this->jobs);
        if($free!==false && $free<$bytes+128*1024*1024)
            throw new Problem('На сервере недостаточно места. Для этого этапа нужно ещё '.ceil(($bytes+128*1024*1024-$free)/1048576).' МиБ.',507);
    }
    // Called under the owner's lock. Only committed offsets can be resumed.
    public function receive(array $a,?array $file): mixed {
        $action=$a['action']??'';
        if($action==='begin'){
            $kind=$a['kind']??'';$size=filter_var($a['size']??null,FILTER_VALIDATE_INT);
            $key=$a['key']??'';
            if(!in_array($kind,['import','restore'],true)||!is_string($key)||!preg_match('/\A[a-f0-9]{64}\z/',$key))throw new Problem('Некорректная загрузка.');
            if(!$size||$size<1||$size>self::UPLOAD_MAX)throw new Problem('Выберите ZIP до 8 ГиБ.',413);
            $this->cleanup();
            foreach(glob($this->jobs.'/*',GLOB_ONLYDIR)?:[] as $dir){
                $old=$this->runtime->read('jobs/'.$this->scope.'/'.basename($dir).'/state');
                if(($old['kind']??'')==='upload'&&($old['key']??null)===$key&&$old['target']===$kind&&$old['size']===$size&&$old['epoch']===(int)$this->user['auth_epoch']){
                    $this->space($size-$old['received']);
                    return ['id'=>$old['id'],'received'=>$old['received'],'hashes'=>$old['hashes']];
                }
            }
            $this->space($size);
            $s=$this->create('upload');
            $s+=['target'=>$kind,'key'=>$key,'size'=>$size,'received'=>0,'hashes'=>[]];
            $this->put($s);
            return ['id'=>$s['id'],'received'=>0,'hashes'=>[]];
        }
        $s=$this->get($a['id']??null);
        if($action==='finish'&&isset($s['received'])&&$s['kind']!=='upload'&&!$s['done']){
            if($s['kind']==='import')return $s['id'];
            return ['ticket'=>$s['id'],'name'=>'Резервная копия Notentica Web',...$s['counts']];
        }
        if($s['kind']!=='upload')throw new Problem('Загрузка уже завершена.',409);
        $path=$this->file($s,'input.zip');
        if($action==='cancel'){$this->removeJob(dirname($path));return null;}
        if($action==='finish'){
            if($s['received']!==$s['size']||filesize($path)!==$s['size'])throw new Problem('Загрузка не завершена.',409);
            $s['kind']=$s['target'];unset($s['hashes'],$s['key']);
            return $this->accept($s);
        }
        if($action!=='part'||!$file||($file['error']??1)!==UPLOAD_ERR_OK||!is_uploaded_file($file['tmp_name']))throw new Problem('Хостинг не принял часть архива. Проверьте лимиты PHP.',413);
        $at=filter_var($a['offset']??null,FILTER_VALIDATE_INT);
        if($at===false||$at<0||$at%self::PART!==0||$at>=$s['size']||$file['size']!==min(self::PART,$s['size']-$at))throw new Problem('Некорректный размер или позиция части.');
        $hash=hash_file('sha256',$file['tmp_name']);
        if(!$hash||$hash!==($a['hash']??null))throw new Problem('Часть архива повреждена.');
        if($at<$s['received']&&$s['hashes'][intdiv($at,self::PART)]===$hash)return $s['received'];
        if($at!==$s['received'])throw new Problem('Части архива не совпадают. Выберите файл заново.',409);
        $this->space($file['size']);
        $out=fopen($path,'c+b');
        if(!$out)throw new Problem('Не удалось создать файл загрузки.',507);
        try{
            chmod($path,0600);
            if(fstat($out)['size']<$at||!ftruncate($out,$at)||fseek($out,$at)!==0)throw new Problem('Ошибка возобновления загрузки.',409);
            $bytes=file_get_contents($file['tmp_name']);
            if($bytes===false||strlen($bytes)!==$file['size'])throw new Problem('Ошибка чтения части.');
            self::write($out,$bytes);
            if(!fflush($out)||!fsync($out))throw new Problem('Ошибка записи архива.',507);
        }finally{fclose($out);}
        $s['received']+=$file['size'];$s['hashes'][]=$hash;$s['expires']=time()+self::TTL;
        $this->put($s);return $s['received'];
    }
    public function upload(string $kind,string $temp,int $size): mixed {
        if(!in_array($kind,['import','restore'],true)||$size<1||$size>self::UPLOAD_MAX)throw new Problem('ZIP должен быть не больше 8 ГиБ.',413);
        $s=$this->create($kind);
        try{
            $path=$this->file($s,'input.zip');if(!move_uploaded_file($temp,$path))throw new Problem('Не удалось принять файл.',503);chmod($path,0600);
        }catch(\Throwable $e){$this->removeJob($this->jobs.'/'.$s['id']);throw $e;}
        return $this->accept($s);
    }
    private function accept(array $s): mixed {
        $kind=$s['kind'];$path=$this->file($s,'input.zip');
        try{
            $z=$this->zip($path);
            try{
                if($kind==='import'){
                    $m=$this->manifest($z,'notentica-export');
                    if(!is_array($m['folders']??null)||!is_array($m['notes']??null))throw new Problem('Некорректный список заметок.');
                    if(count($m['folders'])>self::IMPORT_FOLDERS)throw new Problem('В одном архиве допускается до 10 000 папок.');
                    if(count($m['notes'])>self::IMPORT_NOTES)throw new Problem('В одном архиве допускается до 50 000 заметок.');
                    $folders=[];foreach($m['folders'] as $f){$id=self::identifier($f['id']??null);if(isset($folders[$id]))throw new Problem('Повторяющийся идентификатор папки.');$folders[$id]=self::string($f['name']??'',255);}
                    $needed=0;$seen=[];foreach($m['notes'] as $n){$id=self::identifier($n['id']??null);if(isset($seen[$id])||($n['json']??'')!=="notes/$id.json"||!isset($folders[self::identifier($n['folder_id']??null)]))throw new Problem('Некорректная ссылка на заметку или папку.');$seen[$id]=true;$needed+=$z->statName($n['json'])['size']??0;}
                    $this->space($needed);
                    $s+=['stage'=>'Проверка заметок','completed'=>0,'total'=>count($m['notes']),'folders'=>$folders,'offset'=>0];
                    self::writeFile($this->file($s,'manifest.json'),json_encode(['notes'=>$m['notes']],JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES));
                    self::writeFile($this->file($s,'records.ndjson'),'');$this->put($s);return $s['id'];
                }
                $backupManifest=$this->manifest($z,'notentica-web-backup');
                $this->space($z->statName('data.ndjson')['size']??0);
                $source=$z->getStream('data.ndjson');if(!$source)throw new Problem('В копии нет данных.');
                $target=fopen($this->file($s,'records.ndjson'),'wb');
                try{$n=stream_copy_to_stream($source,$target,self::TOTAL_MAX+1);if($n===false||$n>self::TOTAL_MAX)throw new Problem('Копия слишком велика.');}finally{fclose($source);fclose($target);}
                if(!is_string($backupManifest['sha256']??null)||!hash_equals($backupManifest['sha256'],hash_file('sha256',$this->file($s,'records.ndjson'))))throw new Problem('Контрольная сумма копии не совпала.');
                $s['formatVersion']=$backupManifest['version'];
                $counts=$this->validateRecords($this->file($s,'records.ndjson'),$s['formatVersion']);
                $s+=['base'=>$this->fingerprint(),'counts'=>$counts];$this->put($s);$_SESSION['transfer_last_restore']=$s['id'];
                return ['ticket'=>$s['id'],'name'=>'Резервная копия Notentica Web',...$counts];
            }finally{$z->close();}
        }catch(\Throwable $e){$this->removeJob($this->jobs.'/'.$s['id']);throw $e;}
    }
    private static function writeFile(string $path,string $bytes): void {
        $f=fopen($path,'wb');if(!$f)throw new Problem('Не удалось создать файл.',503);chmod($path,0600);try{self::write($f,$bytes);}finally{fclose($f);}
    }
    // fgets allocates its length argument even when the next record is tiny.
    public static function readRecord($stream): ?string {
        $line='';
        while(($part=fgets($stream,65537))!==false){
            if(strlen($line)+strlen($part)>self::RECORD_MAX)throw new Problem('Слишком большая запись в архиве.');
            $line.=$part;
            if(str_ends_with($part,"\n"))return $line;
        }
        if($line!==''||!feof($stream))throw new Problem('Не удалось прочитать запись в архиве.');
        return null;
    }
    private function records(string $path): \Generator {
        $f=fopen($path,'rb');if(!$f)throw new Problem('Нет файла передачи.',404);
        $total=0;$rows=0;
        try{
            while(($line=self::readRecord($f))!==null){
                $total+=strlen($line);
                if($total>self::TOTAL_MAX||++$rows>100000)throw new Problem('Превышен лимит копии или запись повреждена.');
                yield self::json($line);
            }
        }finally{fclose($f);}
    }
    private function importKey(string $digest): string {return 'i'.$this->user['id'].':'.substr($digest,0,40);}
    public function importStatus(string $id): array {
        $s=$this->get($id,'import');if($s['done'])return $s;
        try{
            if($s['completed']<$s['total']){
                $m=self::json(file_get_contents($this->file($s,'manifest.json')));
                // accept() already validated the entire private ZIP. Completed uploads cannot be appended to.
                $z=new \ZipArchive();
                if($z->open($this->file($s,'input.zip'),\ZipArchive::RDONLY)!==true)throw new Problem('Не удалось открыть ZIP-архив.');
                $deadline=microtime(true)+1;
                $f=fopen($this->file($s,'records.ndjson'),'c+b');ftruncate($f,$s['offset']);fseek($f,$s['offset']);
                try{for($end=min($s['total'],$s['completed']+2000);$s['completed']<$end;$s['completed']++){
                    if(ftell($f)>$s['offset']&&(ftell($f)-$s['offset']>=16*1024*1024||microtime(true)>=$deadline))break;
                    $meta=$m['notes'][$s['completed']];$n=self::json($this->entry($z,$meta['json'],self::NOTE_MAX+1024*1024));
                    if(self::identifier($n['id']??null)!==self::identifier($meta['id'])||self::identifier($n['folder_id']??null)!==self::identifier($meta['folder_id']))throw new Problem('Содержимое заметки не совпадает с манифестом.');
                    $record=['folder'=>self::identifier($n['folder_id']),'title'=>self::string($n['name']??'',4096),'html'=>self::string($n['note']??'',self::NOTE_MAX)];
                    self::write($f,json_encode($record,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES)."\n");
                    unset($record,$n);
                }$s['offset']=ftell($f);$s['expires']=time()+self::TTL;}finally{fclose($f);$z->close();}
                $this->put($s);return $s;
            }
            $this->space($s['offset']*($this->db->driver==='sqlite'?5:1));
            $digest=hash_file('sha256',$this->file($s,'records.ndjson'));$key=$this->importKey(hash('sha256',json_encode($s['folders']).$digest));
            $s['result']=Policy::limit($this->db,$this->user['id'],fn()=>$this->db->transaction(function()use($s,$key){
                if($this->db->query('SELECT value FROM nt_meta WHERE name=?',[$key])->fetchColumn()!==false)return ['imported'=>false,'notes'=>$s['total']];
                $map=[];foreach($s['folders'] as $old=>$name){$this->db->query('INSERT INTO nt_folders(user_id,uuid,name) VALUES (?,?,?)',[$this->user['id'],bin2hex(random_bytes(16)),$name===''?'Без названия':$name]);$map[(string)$old]=(int)$this->db->pdo->lastInsertId();}
                foreach($this->records($this->file($s,'records.ndjson')) as $n)$this->db->query('INSERT INTO nt_notes(user_id,uuid,folder_id,title,html,original_html,plain_text,version) VALUES (?,?,?,?,?,?,?,?)',[$this->user['id'],bin2hex(random_bytes(16)),$map[$n['folder']],$n['title'],$n['html'],$n['html'],self::plain($n['html']),self::stamp()]);
                $this->db->query('INSERT INTO nt_meta(name,value) VALUES (?,?)',[$key,'1']);return ['imported'=>true,'notes'=>$s['total']];
            }));
            $s['done']=true;$s['stage']='Готово';$this->put($s);$this->releaseFiles($s);return $s;
        }catch(\Throwable $e){$s['done']=true;$s['error']=$e instanceof Problem?$e->getMessage():'Не удалось импортировать архив. Изменения не применены.';$this->put($s);$this->releaseFiles($s);return $s;}
    }
    private function releaseFiles(array $s): void {
        foreach(['input.zip','records.ndjson','manifest.json'] as $name){
            $file=$this->file($s,$name);
            if(is_file($file))unlink($file);
        }
    }
    private static function stamp(): string {return (string)((int)(microtime(true)*1000000)*1000);}
    private static function plain(string $html): string {return html_entity_decode(strip_tags(str_replace(['</p>','</div>','</li>','<br>','<br/>','</tr>'], ' ', $html)),ENT_QUOTES|ENT_HTML5,'UTF-8');}
    private function dataRecords(): \Generator {
        $u=$this->user['id'];
        yield ['type'=>'header','format'=>'notentica-web-data','version'=>2];
        foreach(['folders','notes','revisions'] as $table){
            $last=0;
            for(;;){$r=$this->db->query("SELECT * FROM nt_$table WHERE user_id=? AND id>? ORDER BY id LIMIT 1",[$u,$last])->fetch();if(!$r)break;$last=(int)$r['id'];unset($r['user_id']);yield ['type'=>$table,'row'=>$r];}
        }
        $prefix='i'.$u.':';foreach($this->db->query('SELECT name,value FROM nt_meta WHERE name LIKE ?',[$prefix.'%'])->fetchAll() as $r)yield ['type'=>'import','key'=>substr($r['name'],strlen($prefix))];
    }
    private function fingerprint(): string {$h=hash_init('sha256');foreach($this->dataRecords() as $r)hash_update($h,json_encode($r,JSON_THROW_ON_ERROR));return hash_final($h);}
    private function snapshot(string $path,bool $activeOnly=false): void {
        $f=fopen($path,'wb');if(!$f)throw new Problem('Не удалось создать копию.',503);chmod($path,0600);$bytes=0;
        try{$this->db->transaction(function()use($f,&$bytes,$activeOnly){foreach($this->dataRecords() as $r){
            if($activeOnly){
                if(in_array($r['type'],['revisions','import'],true))break;
                if($r['type']==='notes'){
                    if($r['row']['deleted'])continue;
                    unset($r['row']['original_html'],$r['row']['plain_text']);
                }
            }
            $line=json_encode($r,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES)."\n";$bytes+=strlen($line);if(strlen($line)>self::RECORD_MAX||$bytes>self::TOTAL_MAX)throw new Problem('Копия превышает лимит сервера 16 ГиБ.');self::write($f,$line);}});if(!fflush($f)||!fsync($f))throw new Problem('Не удалось завершить копию.',503);}finally{fclose($f);}
    }
    private function pack(string $records,string $target): void {
        $partial=$target.'.partial';
        try{
            $z=new \ZipArchive();if($z->open($partial,\ZipArchive::CREATE|\ZipArchive::EXCL)!==true)throw new Problem('Не удалось создать ZIP.',503);
            $digest=hash_file('sha256',$records);
            $z->addFromString('manifest.json',json_encode(['format'=>'notentica-web-backup','version'=>2,'sha256'=>$digest]));$z->addFile($records,'data.ndjson');if(!$z->close())throw new Problem('Не удалось завершить ZIP.',503);chmod($partial,0600);
            if(filesize($partial)>self::UPLOAD_MAX)throw new Problem('Сжатая копия превышает лимит восстановления 8 ГиБ. Данные не изменены.');
            $check=$this->zip($partial);try{$stream=$check->getStream('data.ndjson');if(!$stream)throw new Problem('Не удалось проверить созданную копию.',503);$hash=hash_init('sha256');try{hash_update_stream($hash,$stream);}finally{fclose($stream);}if(!hash_equals($digest,hash_final($hash)))throw new Problem('Созданная копия повреждена.',503);}finally{$check->close();}
            if(!rename($partial,$target))throw new Problem('Не удалось сохранить готовую копию.',503);
        }finally{if(is_file($partial))unlink($partial);}
    }
    private function validateRecords(string $path,int $formatVersion): array {
        $counts=['folders'=>0,'notes'=>0,'trash'=>0,'revisions'=>0];$folders=[];$notes=[];$seen=[];$header=false;$lastType=0;
        foreach($this->records($path) as $record){
            $type=$record['type']??'';if(!$header){if($type!=='header'||($record['format']??'')!=='notentica-web-data'||($record['version']??0)!==$formatVersion)throw new Problem('Некорректный заголовок копии.');$header=true;continue;}
            $order=['folders'=>1,'notes'=>2,'revisions'=>3,'import'=>4][$type]??0;if(!$order||$order<$lastType)throw new Problem('Неверный порядок записей копии.');$lastType=$order;
            if($type==='import'){if(!preg_match('/\A[a-f0-9]{40}\z/',$record['key']??''))throw new Problem('Некорректная запись импорта.');continue;}
            $r=$record['row']??[];$id=self::identifier($r['id']??null);if(isset($seen[$type.':'.$id]))throw new Problem('Повторяющаяся запись копии.');$seen[$type.':'.$id]=true;
            if($type==='folders'||$type==='notes'){
                if(!is_string($r['uuid']??null)||!preg_match('/\A[a-f0-9]{32}\z/',$r['uuid'])||isset($seen['uuid:'.$r['uuid']]))throw new Problem('Некорректный UUID.');$seen['uuid:'.$r['uuid']]=true;
                if(!in_array($r['pinned']??null,[0,1],true))throw new Problem('Некорректный признак закрепления.');
            }
            if($type==='folders'){self::string($r['name']??null,255);$folders[$id]=true;}
            else{
                self::string($r['title']??null,4096);
                if($type==='revisions'&&$formatVersion===2&&is_string($r['html']??null)&&str_starts_with($r['html'],History::MAGIC)){
                    if(strlen($r['html'])>47*1024*1024)throw new Problem('Слишком большая версия истории.');
                }else self::string($r['html']??null,self::NOTE_MAX);
                if($type==='notes'){
                    if(!isset($folders[self::identifier($r['folder_id']??null)]))throw new Problem('Неизвестная папка.');
                    if(!in_array($r['deleted']??null,[0,1],true))throw new Problem('Некорректный признак корзины.');
                    self::string($r['original_html']??null,self::NOTE_MAX);self::string($r['plain_text']??null,self::NOTE_MAX);self::identifier($r['version']??null);$notes[$id]=true;$counts['trash']+=$r['deleted'];
                }else{if(!isset($notes[self::identifier($r['note_id']??null)]))throw new Problem('Неизвестная заметка в истории.');self::identifier($r['saved_at']??null);}
            }
            $counts[$type]++;
        }
        if(!$header)throw new Problem('Пустой файл копии.');return $counts;
    }
    private function savedBackup(string $kind): string {
        $name=$kind.'-'.gmdate('Ymd-His').'-'.bin2hex(random_bytes(6)).'.zip';$temp=tempnam($this->backups,'.snapshot-');
        try{$this->snapshot($temp);$target=$this->backups.'/'.$name;$this->pack($temp,$target);return $name;}finally{if(is_file($temp))unlink($temp);}
    }
    private function receiptKey(string $id): string {return 'op'.$this->user['id'].':'.$id;}
    private function prefs(): array {return Policy::get($this->db,'backup:'.$this->user['id'])?:$this->runtime->read('backups/'.$this->scope.'/preferences')??['automatic'=>true,'last_backup'=>null,'last_time'=>0];}
    private function listBackups(): array {
        $out=[];foreach(glob($this->backups.'/*.zip')?:[] as $path){$name=basename($path);if(preg_match('/\A(auto|safety)-[0-9]{8}-[0-9]{6}-[a-f0-9]{12}\.zip\z/',$name))$out[]=['id'=>$name,'name'=>str_starts_with($name,'auto-')?'Автоматическая копия':'Страховочная копия','date'=>gmdate('Y-m-d H:i:s',filemtime($path)).' UTC','size'=>filesize($path)];}usort($out,fn($a,$b)=>strcmp($b['date'],$a['date']));return $out;
    }
    private function storageUsage(int $id):array{
        $len=$this->db->driver==='sqlite'?'LENGTH(CAST(%s AS BLOB))':'OCTET_LENGTH(%s)';
        $body=sprintf($len,'title').'+'.sprintf($len,'html');
        $note=$body.'+'.sprintf($len,'original_html').'+'.sprintf($len,'plain_text');
        $usage=['active'=>0,'trash'=>0];
        foreach($this->db->query("SELECT deleted,SUM($note) AS bytes FROM nt_notes WHERE user_id=? GROUP BY deleted",[$id]) as $row){
            $usage[$row['deleted']?'trash':'active']=(int)$row['bytes'];
        }
        $usage['history']=(int)$this->db->query("SELECT COALESCE(SUM($body),0) FROM nt_revisions WHERE user_id=?",[$id])->fetchColumn();
        return $usage;
    }
    public function retention(string $cmd,array $args=[]):array{
        $id=(int)$this->user['id'];$key='retention:'.$id;
        if($cmd==='storage_usage')return $this->storageUsage($id);
        $p=Policy::get($this->db,$key)+['history'=>0,'trash'=>0,'interval'=>1,'last'=>0];
        if($cmd==='retention_get')return $p;
        $change=$cmd==='retention_change';
        $now=time();$at=$now;
        if($change||$cmd==='retention_set'){
            $old=$p;
            $stale='Настройки или данные изменились. Откройте настройки заново.';
            foreach(['history','trash','interval'] as $name){
                if($change&&($args['previous'][$name]??null)!==$old[$name])throw new Problem($stale,409);
                $v=$change?($args['policy'][$name]??null):($args[$name]??null);
                if(!is_int($v)||$v<($name==='interval'?1:0)||$v>3650)throw new Problem('Проверьте срок хранения.');
                $p[$name]=$v;
            }
            $shorter=fn($k)=>$p[$k]>0&&(!$old[$k]||$p[$k]<$old[$k]);
            if(!$change||(!$shorter('history')&&!$shorter('trash'))){
                if(isset($args['preview']))throw new Problem($stale,409);
                Policy::put($this->db,$key,$p);return $p;
            }
            $preview=$args['preview']??null;
            $at=$preview['at']??$now;
            if(!is_int($at)||$at>$now||$now-$at>600)throw new Problem($stale,409);
        }
        $all=$cmd==='clear_history';
        if(!$change&&!$all&&($p['last']+$p['interval']*86400>$now||(!$p['history']&&!$p['trash'])))return [];
        $cut=fn($k)=>$p[$k]&&(!$change||$shorter($k))?($at-86400*$p[$k])*1000000000:0;
        $history=$all?PHP_INT_MAX:$cut('history');$trash=$all?0:$cut('trash');
        $expired='deleted=1 AND CAST(version AS SIGNED) < ?';
        $targets=[
            ['nt_revisions',"CAST(saved_at AS SIGNED) < ? OR note_id IN (SELECT id FROM nt_notes WHERE user_id=? AND $expired)",[$id,$history,$id,$trash]],
            ['nt_notes',$expired,[$id,$trash]]
        ];
        $safety=null;
        if($change){
            $plan=['at'=>$at];
            foreach($targets as [$table,$where,$values]){
                $plan[$table==='nt_notes'?'notes':'versions']=(int)$this->db->query("SELECT COUNT(*) FROM $table WHERE user_id=? AND ($where)",$values)->fetchColumn();
            }
            if($preview===null)return $plan;
            foreach($plan as $k=>$v)if(($preview[$k]??null)!==$v)throw new Problem($stale,409);
            if($plan['notes']||$plan['versions'])$safety=$this->savedBackup('safety');
            if((!$p['history']||$history)&&(!$p['trash']||$trash))$p['last']=$at;
        }else{
            foreach($targets as [$table,$where,$values]){
                if($this->db->query("SELECT 1 FROM $table WHERE user_id=? AND ($where) LIMIT 1",$values)->fetchColumn()){
                    $safety=$this->savedBackup('safety');break;
                }
            }
            if(!$all)$p['last']=$now;
        }
        $this->db->transaction(function()use($targets,$safety,$key,$p,$all){
            if($safety)foreach($targets as [$table,$where,$values])$this->db->query("DELETE FROM $table WHERE user_id=? AND ($where)",$values);
            if(!$all)Policy::put($this->db,$key,$p);
        });
        return ['backup'=>$safety];
    }
    public function automatic(): ?string {
        $this->cleanup();$p=$this->prefs();if(!$p['automatic']||time()-$p['last_time']<86400)return null;
        $name=$this->savedBackup('auto');$p['last_time']=time();$p['last_backup']=gmdate('Y-m-d H:i:s').' UTC';Policy::put($this->db,'backup:'.$this->user['id'],$p);
        $auto=array_values(array_filter($this->listBackups(),fn($r)=>str_starts_with($r['id'],'auto-')));foreach(array_slice($auto,7) as $old)unlink($this->backups.'/'.$old['id']);return $name;
    }
    private function downloadJob(string $backup): string {$s=$this->create('download');$s['backup']=$backup;$s['done']=true;$this->put($s);return $s['id'];}
    public function download(string $id): array {
        $s=$this->get($id);if(!in_array($s['kind'],['download','export'],true)||!$s['done'])throw new Problem('Архив ещё не готов.',409);
        if(isset($s['backup'])){$allowed=array_column($this->listBackups(),'id');if(!in_array($s['backup'],$allowed,true))throw new Problem('Копия не найдена.',404);$path=$this->backups.'/'.$s['backup'];}
        else $path=$this->file($s,'result.zip');
        $f=fopen($path,'rb');if(!$f)throw new Problem('Архив не найден.',404);return ['stream'=>$f,'size'=>filesize($path),'name'=>$s['kind']==='export'?'Notentica-notes.zip':'Notentica-web-backup.zip'];
    }
    public function call(string $cmd,array $a): mixed {
        switch($cmd){
            case 'start_html_export':
                $s=$this->create('export');$this->snapshot($this->file($s,'records.ndjson'),true);
                $s['folders']=[];
                $s+=['total'=>(int)$this->db->query('SELECT COUNT(*) FROM nt_notes WHERE user_id=? AND deleted=0',[$this->user['id']])->fetchColumn(),'completed'=>0,'offset'=>0,'indexOffset'=>0,'pending'=>null];
                self::writeFile($this->file($s,'index.ndjson'),'');$this->put($s);return ['ticket'=>$s['id'],'total'=>$s['total']];
            case 'next_html_export':
                $s=$this->get($a['ticket']??'','export');if($s['done'])return null;
                $f=fopen($this->file($s,'records.ndjson'),'rb');fseek($f,$s['offset']);
                try{while(($line=self::readRecord($f))!==null){$record=self::json($line);
                    if($record['type']==='folders'){
                        $row=$record['row'];
                        $s['folders'][$row['id']]=['id'=>(int)$row['id'],'name'=>$row['name'],'order'=>0];
                    }
                    if(($record['type']??'')==='notes'&&!$record['row']['deleted']){
                        $n=$record['row'];$s['pending']=(int)$n['id'];$s['pendingNext']=ftell($f);$s['pendingTitle']=$n['title'];$s['pendingFolder']=(int)$n['folder_id'];
                        $meta=['id'=>$s['pending'],'name'=>$n['title'],'folder_id'=>$s['pendingFolder'],'order'=>0,'json'=>'notes/'.$s['pending'].'.json'];
                        self::writeFile($this->file($s,'note-'.$s['pending'].'.json'),json_encode($meta+['note'=>$n['html']],JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES));
                        $this->put($s);return ['id'=>(int)$n['id'],'title'=>$n['title'],'html'=>$n['html']];
                    }
                    $s['offset']=ftell($f);
                }}finally{fclose($f);}$this->put($s);return null;
            case 'append_html_export':
                $s=$this->get($a['ticket']??'','export');$html=self::string($a['html']??null,self::NOTE_MAX+1024*1024);$hash=hash('sha256',$html);
                if(isset($s['lastId'])&&$s['lastId']===($a['id']??null)&&$s['lastHash']===$hash)return null;
                if($s['done']||$s['pending']===null||$s['pending']!==($a['id']??null))throw new Problem('Порядок экспорта изменился.',409);
                // A downloaded HTML document cannot execute scripts or load remote resources.
                $prefix='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; img-src data:; style-src &apos;unsafe-inline&apos;; base-uri &apos;none&apos;; form-action &apos;none&apos;">';
                self::writeFile($this->file($s,'note-'.$s['pending'].'.html'),$prefix.'<nav><a href="../index.html">К списку заметок</a></nav><h1>'.htmlspecialchars($s['pendingTitle'],ENT_QUOTES|ENT_SUBSTITUTE,'UTF-8').'</h1>'.$html);
                $f=fopen($this->file($s,'index.ndjson'),'c+b');ftruncate($f,$s['indexOffset']);fseek($f,$s['indexOffset']);
                try{self::write($f,json_encode(['id'=>$s['pending'],'title'=>$s['pendingTitle'],'folder_id'=>$s['pendingFolder']],JSON_THROW_ON_ERROR)."\n");$s['indexOffset']=ftell($f);}finally{fclose($f);}
                $s['offset']=$s['pendingNext'];$s['completed']++;$s['lastId']=$s['pending'];$s['lastHash']=$hash;$s['pending']=null;$this->put($s);return null;
            case 'finish_html_export':
                $s=$this->get($a['ticket']??'','export');if($s['done'])return $s['id'];if($s['completed']!==$s['total']||$s['pending']!==null)throw new Problem('Экспорт не завершён.',409);
                $index=fopen($this->file($s,'index.html'),'wb');$z=new \ZipArchive();if($z->open($this->file($s,'result.zip'),\ZipArchive::CREATE|\ZipArchive::OVERWRITE)!==true)throw new Problem('Не удалось создать ZIP.',503);
                try{
                    self::write($index,'<!doctype html><meta charset="utf-8"><title>Notentica</title><h1>Заметки Notentica</h1><ul>');
                    $notes=[];
                    foreach($this->records($this->file($s,'index.ndjson')) as $r){
                        $n=$r['id'];$folder=$s['folders'][$r['folder_id']]['name'];
                        $notes[]=['id'=>$n,'folder_id'=>$r['folder_id'],'name'=>$r['title'],'order'=>0,'json'=>"notes/$n.json"];
                        foreach(['html','json'] as $ext){
                            if(!$z->addFile($this->file($s,"note-$n.$ext"),"notes/$n.$ext"))throw new Problem('Не удалось добавить заметку в ZIP.');
                        }
                        self::write($index,'<li><a href="notes/'.$n.'.html">'.htmlspecialchars($r['title'],ENT_QUOTES|ENT_SUBSTITUTE,'UTF-8').'</a> · '.htmlspecialchars($folder,ENT_QUOTES|ENT_SUBSTITUTE,'UTF-8').'</li>');
                    }
                    $manifest=['format'=>'notentica-export','version'=>1,'scope'=>'active-notes-in-active-folders','folders'=>array_values($s['folders']),'notes'=>$notes];
                    if(!$z->addFromString('manifest.json',json_encode($manifest,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES)))throw new Problem('Не удалось сохранить оглавление ZIP.');
                    self::write($index,'</ul>');
                }finally{fclose($index);}
                $z->addFile($this->file($s,'index.html'),'index.html');if(!$z->close())throw new Problem('Не удалось завершить ZIP.',503);chmod($this->file($s,'result.zip'),0600);$s['done']=true;$this->put($s);return $s['id'];
            case 'cancel_html_export':
                $s=$this->get($a['ticket']??'','export');if(!$s['done'])$this->removeJob($this->jobs.'/'.$s['id']);return null;
            case 'library_status':$p=$this->prefs();return ['directory'=>'База данных сервера','backup_directory'=>'Закрытый каталог резервных копий сервера','automatic'=>$p['automatic'],'last_backup'=>$p['last_backup'],'backups'=>$this->listBackups()];
            case 'set_automatic_backups':if(!is_bool($a['enabled']??null))throw new Problem('Некорректный параметр.');$p=$this->prefs();$p['automatic']=$a['enabled'];Policy::put($this->db,'backup:'.$this->user['id'],$p);return null;
            case 'automatic_backup':return $this->automatic();
            case 'backup':$s=$this->create('download');$this->snapshot($this->file($s,'records.ndjson'));$this->pack($this->file($s,'records.ndjson'),$this->file($s,'result.zip'));$this->releaseFiles($s);$s['done']=true;$this->put($s);return $s['id'];
            case 'web_backup_download':$id=$a['id']??null;if(!is_string($id)||!in_array($id,array_column($this->listBackups(),'id'),true))throw new Problem('Копия не найдена.',404);return $this->downloadJob($id);
            case 'import_status':
                $status=$this->importStatus($a['id']??'');
                unset($status['folders']);
                return $status;
            case 'cancel_import':$s=$this->get($a['id']??'','import');if(!$s['done']){$s['done']=true;$s['cancelled']=true;$this->put($s);$this->releaseFiles($s);}return null;
            case 'cancel_restore':case 'cancel_purge':
                $kind=$cmd==='cancel_restore'?'restore':'purge';$id=$_SESSION['transfer_last_'.$kind]??null;
                if($id){$s=$this->get($id,$kind);if(!$s['done']){$s['done']=true;$s['cancelled']=true;$this->put($s);$this->releaseFiles($s);}unset($_SESSION['transfer_last_'.$kind]);}return null;
            case 'confirm_restore':
                $s=$this->get($a['ticket']??'','restore');$receipt=$this->db->query('SELECT value FROM nt_meta WHERE name=?',[$this->receiptKey($s['id'])])->fetchColumn();if($receipt!==false)return $receipt;if($s['done'])throw new Problem('Копия уже восстановлена.',409);
                if(!hash_equals($s['base'],$this->fingerprint()))throw new Problem('Данные изменились после выбора копии. Выберите её заново.',409);
                $this->validateRecords($this->file($s,'records.ndjson'),$s['formatVersion']??1);$safety=$this->savedBackup('safety');
                Policy::limit($this->db,$this->user['id'],fn()=>$this->db->transaction(function()use($s,$safety){
                    $u=$this->user['id'];foreach(['revisions','notes','folders'] as $table)$this->db->query("DELETE FROM nt_$table WHERE user_id=?",[$u]);$this->db->query('DELETE FROM nt_meta WHERE name LIKE ?',['i'.$u.':%']);$folders=[];$notes=[];
                    foreach($this->records($this->file($s,'records.ndjson')) as $record){$r=$record['row']??[];
                        switch($record['type']){
                            case 'folders':$this->db->query('INSERT INTO nt_folders(user_id,uuid,name,pinned) VALUES (?,?,?,?)',[$u,$r['uuid'],$r['name'],$r['pinned']]);$folders[(string)$r['id']]=(int)$this->db->pdo->lastInsertId();break;
                            case 'notes':$this->db->query('INSERT INTO nt_notes(user_id,uuid,folder_id,title,html,original_html,plain_text,version,deleted,pinned) VALUES (?,?,?,?,?,?,?,?,?,?)',[$u,$r['uuid'],$folders[(string)$r['folder_id']],$r['title'],$r['html'],$r['original_html'],$r['plain_text'],self::stamp(),$r['deleted'],$r['pinned']]);$notes[(string)$r['id']]=(int)$this->db->pdo->lastInsertId();break;
                            case 'revisions':$this->db->query('INSERT INTO nt_revisions(user_id,note_id,title,html,saved_at) VALUES (?,?,?,?,?)',[$u,$notes[(string)$r['note_id']],$r['title'],$r['html'],$r['saved_at']]);break;
                            case 'import':$this->db->query('INSERT INTO nt_meta(name,value) VALUES (?,?)',[$this->importKey($record['key']),'1']);break;
                        }
                    }
                    History::validate($this->db,$u);
                    $this->db->query('INSERT INTO nt_meta(name,value) VALUES (?,?)',[$this->receiptKey($s['id']),$safety]);
                }));$s['done']=true;$this->put($s);$this->releaseFiles($s);return $safety;
            case 'prepare_purge':
                $id=$a['id']??null;if($id!==null&&(!is_int($id)||$id<1))throw new Problem('Некорректная заметка.');$args=[$this->user['id']];$where='user_id=? AND deleted=1';if($id!==null){$where.=' AND id=?';$args[]=$id;}
                $ids=$this->db->query('SELECT id FROM nt_notes WHERE '.$where,$args)->fetchAll(\PDO::FETCH_COLUMN);if(!$ids)return null;$revisions=0;foreach($ids as $n)$revisions+=(int)$this->db->query('SELECT COUNT(*) FROM nt_revisions WHERE user_id=? AND note_id=?',[$this->user['id'],$n])->fetchColumn();
                $s=$this->create('purge');$s+=['ids'=>$ids,'base'=>$this->fingerprint()];$this->put($s);$_SESSION['transfer_last_purge']=$s['id'];return ['ticket'=>$s['id'],'notes'=>count($ids),'revisions'=>$revisions];
            case 'confirm_purge':
                $s=$this->get($a['ticket']??'','purge');$receipt=$this->db->query('SELECT value FROM nt_meta WHERE name=?',[$this->receiptKey($s['id'])])->fetchColumn();if($receipt!==false)return $receipt;if($s['done']||!hash_equals($s['base'],$this->fingerprint()))throw new Problem('Содержимое изменилось. Повторите подтверждение.',409);$safety=$this->savedBackup('safety');
                $this->db->transaction(function()use($s,$safety){foreach($s['ids'] as $id){$this->db->query('DELETE FROM nt_revisions WHERE user_id=? AND note_id=?',[$this->user['id'],$id]);$this->db->query('DELETE FROM nt_notes WHERE user_id=? AND id=? AND deleted=1',[$this->user['id'],$id]);}$this->db->query('INSERT INTO nt_meta(name,value) VALUES (?,?)',[$this->receiptKey($s['id']),$safety]);});$s['done']=true;$this->put($s);$this->releaseFiles($s);return $safety;
            default:throw new Problem('Неизвестная операция передачи.',400);
        }
    }
}
