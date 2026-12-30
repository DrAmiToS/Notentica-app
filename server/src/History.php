<?php
declare(strict_types=1);
namespace Notentica;

/** Reverse byte patches. Wire format shared with src-tauri/src/history.rs. */
final class History {
    const MAGIC="\0NT1:";
    private const LIMIT=33554432;
    private static function invalid():never {
        throw new Problem('Не удалось проверить версию заметки. Текущий текст не изменён.',409);
    }
    private static function header(string $body):array {
        if(!str_starts_with($body,self::MAGIC))return [0,'-','',''];
        $parts=explode(':',$body,5);
        if(count($parts)!==5||!preg_match('/\A(?:[0-9]|1[0-9])\z/',$parts[1]))self::invalid();
        return [(int)$parts[1],$parts[2],$parts[3],$parts[4]];
    }
    private static function literal(string $text):string {
        return $text===''?'':pack('N',strlen($text)).$text;
    }
    private static function copy(int $start,int $size):string {
        return $size?pack('NN',0x80000000|$size,$start):'';
    }
    // Compare long HTML runs in chunks, then resolve only the mismatched edge byte by byte.
    private static function diff(string $a,string $b,int $offset=0,int $level=0):string {
        $x=strlen($a);$y=strlen($b);$limit=min($x,$y);
        $left=0;$right=0;
        while($left+8192<=$limit&&substr($a,$left,8192)===substr($b,$left,8192))$left+=8192;
        while($left<$limit&&$a[$left]===$b[$left])$left++;
        $limit-=$left;
        while($right+8192<=$limit&&substr($a,$x-$right-8192,8192)===substr($b,$y-$right-8192,8192))$right+=8192;
        while($right<$limit&&$a[$x-1-$right]===$b[$y-1-$right])$right++;
        $length=$x-$left-$right;$mid=intdiv($length,2);
        $start=$offset+$left;
        $i=$level<5&&$length>=1024?strpos($b,substr($a,$left+$mid,64),$left):false;
        if($i!==false&&$i+64<=$y-$right){
            $middle=self::diff(substr($a,$left,$mid),substr($b,$left,$i-$left),$start,$level+1)
                .self::copy($offset+$i,64)
                .self::diff(substr($a,$left+$mid+64,$length-$mid-64),substr($b,$i+64,$y-$right-$i-64),$offset+$i+64,$level+1);
        }else $middle=self::literal(substr($a,$left,$length));
        return self::copy($offset,$left).$middle.self::copy($offset+$y-$right,$right);
    }
    private static function encode(string $old,string $next,int $depth,string $group):string {
        $bytes=$depth?self::diff($old,$next):self::literal($old);
        $compressed=gzcompress($bytes,1);
        if($compressed===false)self::invalid();
        return self::MAGIC.$depth.':'.$group.':'.hash('sha256',$old).':'.base64_encode($compressed);
    }
    public static function apply(string $body,string $next):string {
        if(!str_starts_with($body,self::MAGIC))return $body;
        if(strlen($body)>(47<<20))self::invalid();
        [$depth,,$digest,$text]=self::header($body);
        $compressed=base64_decode($text,true);
        if($compressed===false)self::invalid();
        $bytes=@gzuncompress($compressed,self::LIMIT+4096);
        if($bytes===false)self::invalid();
        $result='';$pos=0;$ops=0;$size=strlen($bytes);
        while($pos<$size){
            if(++$ops>512||$pos+4>$size)self::invalid();
            $code=unpack('N',$bytes,$pos)[1];$pos+=4;
            $len=$code&0x7fffffff;
            if(!$len||strlen($result)+$len>self::LIMIT)self::invalid();
            if($code!==$len){
                if(!$depth||$pos+4>$size)self::invalid();
                $start=unpack('N',$bytes,$pos)[1];$pos+=4;
                if($start+$len>strlen($next))self::invalid();
                $result.=substr($next,$start,$len);
            }else{
                if($pos+$len>$size)self::invalid();
                $result.=substr($bytes,$pos,$len);$pos+=$len;
            }
        }
        if(!hash_equals($digest,hash('sha256',$result))||!mb_check_encoding($result,'UTF-8'))self::invalid();
        return $result;
    }
    public static function record(Database $db,array $old,array $next,string $now,mixed $group):void {
        $group=is_string($group)&&preg_match('/\A[a-f0-9]{32}\z/D',$group)?$group:'-';
        $key=[$old['user_id'],$old['id']];
        $bytes=$db->driver==='sqlite'?'CAST(html AS BLOB)':'BINARY html';
        $last=$db->query("SELECT id,title,SUBSTR($bytes,1,112) AS marker,saved_at FROM nt_revisions WHERE user_id=? AND note_id=? ORDER BY id DESC LIMIT 1",$key)->fetch();
        $depth=1;
        if($last){
            [$previous,$token]=self::header($last['marker']??'');
            $age=(int)$now-(int)$last['saved_at'];
            if($group!=='-'&&$group===$token&&$age>=0&&$age<300_000_000_000){
                $lastBody=$db->query('SELECT html FROM nt_revisions WHERE user_id=? AND note_id=? AND id=?',[...$key,$last['id']])->fetchColumn();
                $base=self::apply($lastBody,$old['html']);
                unset($lastBody);
                if($base===$next['html']&&$last['title']===$next['title']){
                    $db->query('DELETE FROM nt_revisions WHERE user_id=? AND note_id=? AND id=?',[...$key,$last['id']]);
                }elseif($previous){
                    $body=self::encode($base,$next['html'],$previous,$group);
                    $db->query('UPDATE nt_revisions SET html=? WHERE user_id=? AND note_id=? AND id=?',[$body,...$key,$last['id']]);
                }
                return;
            }
            if($age<0)$now=$last['saved_at'];
            $depth=($previous+1)%20;
        }
        $body=self::encode($old['html'],$next['html'],$depth,$group);
        $db->query('INSERT INTO nt_revisions(user_id,note_id,title,html,saved_at) VALUES (?,?,?,?,?)',[...$key,$old['title'],$body,$now]);
    }
    public static function load(Database $db,array $note,int $revision):array {
        $key=[$note['user_id'],$note['id']];
        $bytes=$db->driver==='sqlite'?'CAST(html AS BLOB)':'BINARY html';
        $rows=$db->query("SELECT id,title,SUBSTR($bytes,1,6) AS marker FROM nt_revisions WHERE user_id=? AND note_id=? AND id>=? ORDER BY id LIMIT 20",[...$key,$revision])->fetchAll();
        if(!$rows||(int)$rows[0]['id']!==$revision)throw new Problem('Версия не найдена.',404);
        $ids=[];
        foreach($rows as $row){
            $ids[]=$row['id'];$prefix=$row['marker']??'';
            if(!str_starts_with($prefix,self::MAGIC)||$prefix===self::MAGIC.'0')break;
        }
        $html=$note['html'];
        foreach(array_reverse($ids) as $id){
            $body=$db->query('SELECT html FROM nt_revisions WHERE user_id=? AND note_id=? AND id=?',[...$key,$id])->fetchColumn();
            if(!is_string($body))self::invalid();
            $html=self::apply($body,$html);
        }
        return ['title'=>$rows[0]['title'],'html'=>$html];
    }
    // Verify every chain inside the restore transaction, one revision at a time.
    public static function validate(Database $db,int $owner):void {
        $id=0;
        while($note=$db->query('SELECT n.id,n.html FROM nt_notes n WHERE n.user_id=? AND n.id>? AND EXISTS(SELECT 1 FROM nt_revisions r WHERE r.user_id=n.user_id AND r.note_id=n.id) ORDER BY n.id LIMIT 1',[$owner,$id])->fetch()){
            $id=$note['id'];$html=$note['html'];unset($note);$count=0;$last=PHP_INT_MAX;
            while($row=$db->query('SELECT id,html FROM nt_revisions WHERE user_id=? AND note_id=? AND id<? ORDER BY id DESC LIMIT 1',[$owner,$id,$last])->fetch()){
                $last=$row['id'];$count=self::header(substr($row['html'],0,112))[0]?$count+1:0;
                if($count>=20)self::invalid();
                $html=self::apply($row['html'],$html);
            }
        }
    }
}
