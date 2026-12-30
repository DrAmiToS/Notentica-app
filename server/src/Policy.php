<?php
declare(strict_types=1);
namespace Notentica;
final class Policy {
    public static function get(Database $db,string $key):array{
        $v=$db->query('SELECT value FROM nt_meta WHERE name=?',[$key])->fetchColumn();
        return $v===false?[]:json_decode($v,true,16,JSON_THROW_ON_ERROR);
    }
    public static function put(Database $db,string $key,array $v):void{
        $sql=$db->driver==='sqlite'?'ON CONFLICT(name) DO UPDATE SET value=excluded.value':'ON DUPLICATE KEY UPDATE value=VALUES(value)';
        $db->query("INSERT INTO nt_meta(name,value) VALUES (?,?) $sql",[$key,json_encode($v,JSON_THROW_ON_ERROR)]);
    }
    public static function usage(Database $db,int $id):int{
        $sum=0;
        foreach(['nt_folders'=>['name'],'nt_notes'=>['title','html','original_html','plain_text'],'nt_revisions'=>['title','html']] as $table=>$cols){
            $expr=implode('+',array_map(fn($col)=>$db->driver==='sqlite'?"length(CAST($col AS BLOB))":"OCTET_LENGTH($col)",$cols));
            $sum+=(int)$db->query("SELECT COALESCE(SUM($expr),0) FROM $table WHERE user_id=?",[$id])->fetchColumn();
        }
        return $sum;
    }
    public static function limit(Database $db,int $id,callable $fn):mixed{
        $quota=(self::get($db,'user:'.$id)['quota']??0)*1048576;
        if(!$quota)return $fn();
        return $db->transaction(function()use($db,$id,$quota,$fn){
            $before=self::usage($db,$id);$result=$fn();
            if(self::usage($db,$id)>max($quota,$before))throw new Problem('Превышена квота данных. Освободите место или обратитесь к администратору.',409);
            return $result;
        });
    }
    public static function sessions(Database $db,int $id):array{
        $out=[];$prefix='sess:'.$id.':';
        foreach($db->query('SELECT name,value FROM nt_meta WHERE name LIKE ?',[$prefix.'%'])->fetchAll() as $item){
            $s=json_decode($item['value'],true);
            if($s['time']<time()-3600||$s['epoch']!=$_SESSION['epoch'])continue;
            $key=substr($item['name'],strlen($prefix));$out[]=$s+['id'=>$key,'current'=>$key===($_SESSION['device']??'')];
        }
        return $out;
    }
}
