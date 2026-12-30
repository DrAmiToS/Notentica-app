<?php
declare(strict_types=1);
namespace Notentica;

/** A logical, data-only snapshot. SQL identifiers come exclusively from this list. */
final class ServerDatabase {
    private const TABLES=[
        'nt_meta'=>'name,value',
        'nt_users'=>'id,login,password_hash,recovery_hash,auth_epoch',
        'nt_folders'=>'id,user_id,uuid,name,pinned',
        'nt_notes'=>'id,user_id,uuid,folder_id,title,html,original_html,plain_text,version,deleted,pinned',
        'nt_revisions'=>'id,user_id,note_id,title,html,saved_at'
    ];
    private string $dir;
    function __construct(private Runtime $r,private Database $db){
        $this->dir=$r->data.'/database-backups';
        if(!is_dir($this->dir)&&!mkdir($this->dir,0700)&&!is_dir($this->dir))throw new Problem('Недоступен каталог копий.',503);
    }
    function settings(): array {
        $raw=$this->db->query("SELECT value FROM nt_meta WHERE name='server-backups'")->fetchColumn();
        return $raw===false?['enabled'=>true,'days'=>7]:json_decode($raw,true,8,JSON_THROW_ON_ERROR);
    }
    function configure(array $a):void{
        if(!is_bool($a['enabled']??null)||!is_int($a['days']??null)||$a['days']<1||$a['days']>3650)throw new Problem('Срок хранения от 1 до 3650 дней.');
        $this->db->transaction(function()use($a){
            $this->db->query("DELETE FROM nt_meta WHERE name='server-backups'");
            $this->db->query("INSERT INTO nt_meta(name,value) VALUES ('server-backups',?)",[json_encode(['enabled'=>$a['enabled'],'days'=>$a['days']])]);
        });
    }
    function status():array{
        $files=[];
        foreach(glob($this->dir.'/*.zip')?:[] as $path){
            if(is_link($path)||!preg_match('/\A(daily|manual|safety)-\d{8}-\d{6}-[a-f0-9]{12}\.zip\z/',basename($path)))continue;
            $files[]=['name'=>basename($path),'size'=>filesize($path),'time'=>filemtime($path)];
        }
        usort($files,fn($a,$b)=>$b['time']<=>$a['time']);
        return $this->settings()+['files'=>$files,'ready'=>is_file($this->r->data.'/restore.zip')];
    }
    function daily():void{
        $state=$this->status();if(!$state['enabled'])return;
        $daily=array_filter($state['files'],fn($f)=>str_starts_with($f['name'],'daily-'));
        foreach($daily as $f)if($f['time']>time()-86400)return;
        $this->save('daily');
        foreach($daily as $f)if($f['time']<time()-86400*$state['days'])unlink($this->dir.'/'.$f['name']);
    }
    private static function allowed(string $name):bool{
        return !str_starts_with($name,'sess:')&&!in_array($name,['schema','instance','session-generation'],true)&&!preg_match('/^op[0-9]+:/',$name);
    }
    function save(string $kind):string{
        $name=$kind.'-'.gmdate('Ymd-His').'-'.bin2hex(random_bytes(6)).'.zip';
        $path=$this->dir.'/'.$name;$data=$path.'.ndjson';
        try{
            $out=fopen($data,'xb');if(!$out)throw new Problem('Не удалось создать файл копии.');
            chmod($data,0600);
            try{
                $count=$this->db->transaction(function()use($out){
                    $count=0;
                    foreach(self::TABLES as $table=>$columns){
                        $cursor=explode(',',$columns)[0];$last=null;
                        while(true){
                            $row=$this->db->query("SELECT $columns FROM $table ".($last===null?'':"WHERE $cursor>? ")."ORDER BY $cursor LIMIT 1",$last===null?[]:[$last])->fetch();
                            if(!$row)break;$last=$row[$cursor];
                            if($table==='nt_meta'&&!self::allowed($last))continue;
                            $line=json_encode([$table,array_values($row)],JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES)."\n";
                            if(strlen($line)>128*1024*1024||fwrite($out,$line)!==strlen($line))throw new Problem('Недостаточно места или запись слишком велика.');
                            $count++;unset($row,$line);
                        }
                    }
                    return $count;
                });
                if(!fflush($out)||!fsync($out))throw new Problem('Ошибка записи копии.');
            }finally{fclose($out);}
            $zip=new \ZipArchive();
            if($zip->open($path.'.partial',\ZipArchive::CREATE|\ZipArchive::EXCL)!==true)throw new Problem('Не удалось создать ZIP.');
            $meta=['format'=>'notentica-database','schema'=>2,'count'=>$count,'sha256'=>hash_file('sha256',$data)];
            if(!$zip->addFromString('manifest.json',json_encode($meta))||!$zip->addFile($data,'database.ndjson')||!$zip->close())throw new Problem('Ошибка архивации.');
            chmod($path.'.partial',0600);
            $this->read($path.'.partial',false,$meta);
            if(!rename($path.'.partial',$path))throw new Problem('Ошибка публикации копии.');
            return $name;
        }finally{foreach([$data,$path.'.partial'] as $tmp)if(is_file($tmp))unlink($tmp);}
    }
    private function read(string $path,bool $insert,?array $expected=null):void{
        $zip=new \ZipArchive();
        if($zip->open($path,\ZipArchive::CHECKCONS)!==true)throw new Problem('Не удалось открыть серверную копию.');
        try{
            $m=json_decode((string)$zip->getFromName('manifest.json',4096),true);
            if($zip->numFiles!==2||($m['format']??null)!=='notentica-database'||!in_array($m['schema']??0,[1,2],true)||($expected&&$m!==$expected))throw new Problem('Нужна полная копия базы Notentica.');
            $in=$zip->getStream('database.ndjson');if(!$in)throw new Problem('Отсутствуют записи.');
            $hash=hash_init('sha256');$count=0;
            try{
                while(($line=Transfer::readRecord($in))!==null){
                    hash_update($hash,$line);$count++;
                    if(!$insert)continue;
                    [$table,$values]=json_decode($line,true,8,JSON_THROW_ON_ERROR);
                    $cols=self::TABLES[$table]??null;
                    if(!$cols||!is_array($values)||!array_is_list($values)||count($values)!==substr_count($cols,',')+1||($table==='nt_meta'&&!self::allowed($values[0])))throw new Problem('Неверная структура базы.');
                    foreach($values as $v)if(!is_string($v)&&!is_int($v))throw new Problem('Неверное значение.');
                    $params=implode(',',array_fill(0,count($values),'?'));
                    $this->db->query("INSERT INTO $table ($cols) VALUES ($params)",$values);
                    unset($values);
                }
            }finally{fclose($in);}
            if($count!==($m['count']??0)||hash_final($hash)!==($m['sha256']??null))throw new Problem('Копия повреждена. Проверьте контрольную сумму.');
        }finally{$zip->close();}
    }
    function restore():void{
        $path=$this->r->data.'/restore.zip';
        if(!is_file($path)||is_link($path))throw new Problem('Поместите полную копию в закрытый каталог var под именем restore.zip.');
        if($this->db->query('SELECT COUNT(*) FROM nt_users')->fetchColumn()!=1||$this->db->query('SELECT COUNT(*) FROM nt_notes')->fetchColumn()!=0||$this->db->query('SELECT COUNT(*) FROM nt_folders')->fetchColumn()>1)throw new Problem('Для переноса нужна новая пустая установка с одним администратором.',409);
        $this->read($path,false);
        $this->save('safety');
        $this->db->transaction(function()use($path){
            foreach(['nt_folders','nt_users'] as $table)$this->db->query("DELETE FROM $table");
            $this->db->query("DELETE FROM nt_meta WHERE name NOT IN ('schema','instance')");
            $this->read($path,true);
            $admin=false;
            foreach($this->db->query('SELECT * FROM nt_users')->fetchAll() as $user){
                History::validate($this->db,(int)$user['id']);
                $p=(new Accounts($this->r,$this->db))->profile($user);
                if(!$p['disabled']&&$p['role']==='admin')$admin=true;
            }
            if(!$admin)throw new Problem('Нет активного администратора.');
            $this->db->query("INSERT INTO nt_meta(name,value) VALUES ('session-generation',?)",[bin2hex(random_bytes(16))]);
        });
        rename($path,$this->dir.'/restored-'.bin2hex(random_bytes(8)).'.zip');
    }
    function download(string $name):string{
        if(!in_array($name,array_column($this->status()['files'],'name'),true))throw new Problem('Копия не найдена.',404);
        return $this->dir.'/'.$name;
    }
}
